"""Authenticated CMS AES-256-GCM backup envelopes; offline RSA recipient keys.
Never overwrites key/storage generations, deletes plaintext sources or uploads data.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import secrets
import tarfile
import shutil
from backup import protected,verify,verify_integrity,validate_manifest_metadata,migration_hash
from image_policy import locked
from secret_policy import password_policy


def sha(path):
    with Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()


def crypto(mounts,script):
    user=str(os.getuid())+':'+str(os.getgid()) if os.name!='nt' else '0:0'
    args=['docker','run','--rm','--network','none','--read-only','--user',user,'--cap-drop','ALL','--security-opt','no-new-privileges:true',
          '--memory','256m','--cpus','0.5','--pids-limit','64',
          '--tmpfs','/tmp:rw,noexec,nosuid,size=16m,mode=1777','--entrypoint','sh']
    for source,target,readonly in mounts:
        args+=['--mount','type=bind,src='+str(Path(source).absolute())+',dst='+target+(',readonly' if readonly else '')]
    args+=[locked()['backend']['id'],'-c','set -eu; umask 077; '+script]
    p=subprocess.run(args,capture_output=True,timeout=600)
    if p.returncode:raise RuntimeError('Backup cryptography failed; private output withheld')


def keygen(directory,password_file):
    directory=protected(directory,create=True);password_file=Path(password_file).absolute()
    protected(password_file.parent)
    if password_file.is_symlink() or not password_file.is_file() or len(password_file.read_bytes().strip())<32:raise ValueError('Protected independent CSPRNG passphrase file required')
    password_policy(password_file.read_bytes())
    if password_file.parent==directory:raise ValueError('Keep key passphrase in separate protected custody')
    crypto([(directory,'/keys',False),(password_file,'/passphrase',True)],
        'openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -aes-256-cbc -pass file:/passphrase -out /keys/recovery.key 2>/dev/null; '
        'openssl req -new -x509 -key /keys/recovery.key -passin file:/passphrase -subj /CN=StockFlow-Offline-Recovery -days 3650 -sha256 -out /keys/recovery.crt 2>/dev/null; '
        'chmod 0400 /keys/recovery.key; chmod 0444 /keys/recovery.crt')
    return {'format':'RSA3072 encrypted PKCS8 recipient','certificate_sha256':sha(directory/'recovery.crt')}


def seal(manifest,certificate,key,password_file):
    archive,original=verify_integrity(manifest);certificate=Path(certificate).absolute();protected(certificate.parent)
    if certificate.is_symlink() or not certificate.is_file():raise ValueError('Missing recipient certificate')
    name=archive.name+'.cms';destination=archive.with_name(name);part=archive.with_name(name+'.partial');metadata=archive.with_name(archive.stem+'.sealed.json')
    if any(p.exists() for p in (destination,part,metadata)):raise ValueError('Existing envelope generation refused')
    key=Path(key).absolute();password_file=Path(password_file).absolute();protected(key.parent);protected(password_file.parent)
    if any(p.is_symlink() or not p.is_file() for p in (key,password_file)):raise ValueError('Missing signing/recovery inputs')
    if key.parent==archive.parent or password_file.parent==archive.parent:raise ValueError('Separate key/passphrase custody required')
    manifest=Path(manifest).absolute()
    if manifest.name!=archive.stem+'.json':raise ValueError('Canonical backup manifest name required')
    with part.open('xb'):pass  # Atomic reservation; another seal cannot overwrite it.
    try:
        crypto([(archive.parent,'/backup',False),(certificate,'/recipient.crt',True),(key,'/key',True),(password_file,'/passphrase',True)],
               'set -o pipefail; tar -C /backup -cf - '+archive.name+' '+manifest.name+' | '
               'openssl cms -sign -stream -binary -nodetach -nosmimecap -md sha256 -signer /recipient.crt -inkey /key -passin file:/passphrase -outform DER | '
               'openssl cms -encrypt -stream -binary -aes-256-gcm -outform DER -out /backup/'+part.name+' -recip /recipient.crt -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256')
        part.rename(destination)
        envelope={'format':1,'algorithm':'CMS-SignedData-AuthEnvelopedData-AES-256-GCM-RSA3072','ciphertext':name,'bytes':destination.stat().st_size,
                  'sha256':sha(destination),'recipient_certificate_sha256':sha(certificate),'backup_manifest':original}
        with metadata.open('x') as stream:json.dump(envelope,stream,indent=2);stream.flush();os.fsync(stream.fileno())
        return metadata,envelope
    except Exception:
        if part.exists():part.unlink()
        raise


def unseal(sealed_manifest,destination,key,password_file,certificate,*,authentication_only=False):
    sealed_manifest=Path(sealed_manifest).absolute();protected(sealed_manifest.parent)
    if sealed_manifest.is_symlink():raise ValueError('Symlink envelope refused')
    value=json.loads(sealed_manifest.read_text())
    if not isinstance(value,dict) or set(value)!={'format','algorithm','ciphertext','bytes','sha256','recipient_certificate_sha256','backup_manifest'}:raise ValueError('Unknown envelope metadata')
    if type(value['format']) is not int or value['format']!=1 or value['algorithm']!='CMS-SignedData-AuthEnvelopedData-AES-256-GCM-RSA3072':raise ValueError('Unsupported encrypted format')
    if type(value['bytes']) is not int or value['bytes']<=0:raise ValueError('Invalid ciphertext size')
    name=value.get('ciphertext','')
    if not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.dump\.cms',name):raise ValueError('Unsafe ciphertext path')
    ciphertext=sealed_manifest.parent/name
    if ciphertext.is_symlink() or not ciphertext.is_file() or ciphertext.stat().st_size!=value['bytes'] or sha(ciphertext)!=value['sha256']:raise ValueError('Ciphertext missing, truncated or corrupted')
    key=Path(key).absolute();password_file=Path(password_file).absolute();protected(key.parent);protected(password_file.parent)
    if any(p.is_symlink() or not p.is_file() for p in (key,password_file)):raise ValueError('Missing protected recovery inputs')
    certificate=Path(certificate).absolute();protected(certificate.parent)
    if certificate.is_symlink() or not certificate.is_file() or sha(certificate)!=value['recipient_certificate_sha256']:raise ValueError('Untrusted recovery certificate')
    if key.parent==ciphertext.parent or password_file.parent==ciphertext.parent:raise ValueError('Separate ciphertext/key/passphrase custody required')
    backup=value['backup_manifest'];validate_manifest_metadata(backup);archive_name=backup['archive']
    if not authentication_only and backup['migration_sha256']!=migration_hash():raise ValueError('Incompatible archive or application migration inventory')
    if not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.dump',archive_name) or name!=archive_name+'.cms':raise ValueError('Envelope/manifest mismatch')
    destination=protected(destination,create=True);partial=destination/(archive_name+'.partial')
    signed=destination/'signed.partial';payload=destination/'payload.partial'
    try:
        crypto([(ciphertext,'/ciphertext',True),(key,'/key',True),(certificate,'/trusted.crt',True),(password_file,'/passphrase',True),(destination,'/restore',False)],
            'openssl cms -decrypt -binary -inform DER -in /ciphertext -inkey /key -passin file:/passphrase -out /restore/signed.partial; '
            'openssl cms -verify -binary -inform DER -in /restore/signed.partial -CAfile /trusted.crt -purpose any -out /restore/payload.partial 2>/dev/null')
        manifest_name=Path(archive_name).stem+'.json'
        with tarfile.open(payload) as package:
            members=package.getmembers()
            if len(members)!=2 or {m.name for m in members}!={archive_name,manifest_name} or any(not m.isfile() for m in members):raise ValueError('Unsafe signed payload')
            if package.getmember(manifest_name).size>65536:raise ValueError('Invalid signed manifest size')
            authenticated=json.load(package.extractfile(manifest_name))
            if authenticated!=backup:raise ValueError('Unauthenticated manifest metadata')
            with package.extractfile(archive_name) as source,partial.open('xb') as output:shutil.copyfileobj(source,output)
        if partial.stat().st_size!=backup['bytes'] or sha(partial)!=backup['sha256']:raise ValueError('Decrypted archive integrity mismatch')
        partial.rename(destination/archive_name)
        manifest=destination/(Path(archive_name).stem+'.json')
        with manifest.open('x') as stream:json.dump(backup,stream,indent=2)
        # Authentication proves a known historical artifact's integrity. It is
        # not permission to restore: CLI unseal and database.restore stay strict.
        (verify_integrity if authentication_only else verify)(manifest)
        signed.unlink();payload.unlink()
        return manifest
    except Exception:
        # Only our newly created partial is removed. No existing backup is touched.
        for path in (partial,signed,payload):
            if path.exists():path.unlink()
        raise


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=['keygen','seal','unseal']);p.add_argument('--directory');p.add_argument('--password-file');p.add_argument('--manifest');p.add_argument('--certificate');p.add_argument('--destination');p.add_argument('--key');a=p.parse_args()
    try:
        if a.action=='keygen':print(json.dumps(keygen(a.directory,a.password_file)))
        elif a.action=='seal':print(json.dumps(seal(a.manifest,a.certificate,a.key,a.password_file)[1]))
        else:print('Authenticated archive staged: '+unseal(a.manifest,a.destination,a.key,a.password_file,a.certificate).name)
    except Exception as error:raise SystemExit('Encrypted backup refused/failed: '+type(error).__name__)
