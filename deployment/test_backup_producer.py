"""Producer tests: fresh, network-isolated PostgreSQL; never owner data/backups."""
from pathlib import Path
import hashlib
import json
import secrets
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
import zlib

import backup
import backup_crypto as cms
from image_policy import locked
import windowless_jobs


def history(limit):
    files={int(p.name.split('__')[0][1:]):p for p in (backup.ROOT/'backend/src/main/resources/db/migration').glob('*.sql')}
    rows=[]
    for v in range(1,limit+1):
        p=files[v];crc=zlib.crc32(p.read_bytes().decode('utf-8-sig').replace('\r','').replace('\n','').encode())
        if crc>=2**31:crc-=2**32
        rows.append(f'{v}\t{v}\tSynthetic\tSQL\t{p.name}\t{crc}\tstockflow_owner\t2026-12-13 00:00:00\t1\tt')
    return 'COPY public.flyway_schema_history (installed_rank, version, description, type, script, checksum, installed_by, installed_on, execution_time, success) FROM stdin;\n'+'\n'.join(rows)+'\n\\.\n'


class ProducerMetadataTests(unittest.TestCase):
    def test_V42_prefix_excludes_unapplied_V43(self):
        digest=hashlib.sha256()
        for p in sorted((backup.ROOT/'backend/src/main/resources/db/migration').glob('*.sql')):
            if int(p.name.split('__')[0][1:])<=42:digest.update(p.name.encode());digest.update(p.read_bytes())
        self.assertEqual(backup.migration_hash_from_history(history(42)),digest.hexdigest())
        self.assertNotEqual(digest.hexdigest(),backup.migration_hash())

    def test_V43_snapshot_matches_current_source(self):
        self.assertEqual(backup.migration_hash_from_history(history(43)),backup.migration_hash())

    def test_physical_row_order_is_irrelevant_but_duplicate_ranks_fail(self):
        lines=history(42).splitlines()
        reordered='\n'.join([lines[0],*reversed(lines[1:-1]),lines[-1]])+'\n'
        self.assertEqual(backup.migration_hash_from_history(reordered),backup.migration_hash_from_history(history(42)))
        with self.assertRaises(ValueError):backup.migration_hash_from_history(history(42).replace('2\t2\tSynthetic','1\t2\tSynthetic'))

    def test_missing_failed_unknown_gapped_or_changed_history_fails_closed(self):
        text=history(42)
        variants=['',text.replace('COPY public.flyway_schema_history','COPY public.other'),
                  text.replace('\t1\tt\n','\t1\tf\n',1),
                  text.replace('\tSQL\t','\tBASELINE\t',1),
                  text.replace('1\t1\tSynthetic','1\t99\tSynthetic',1),
                  text.replace('\tV1__','\tUnknown_V1__',1),
                  text.replace('\tstockflow_owner\t','0\tstockflow_owner\t',1),
                  text+text]
        for bad in variants:
            with self.subTest():
                with self.assertRaises(ValueError):backup.migration_hash_from_history(bad)

    def test_extraction_failure_has_no_checkout_fallback(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(backup.subprocess,'run',return_value=subprocess.CompletedProcess([],1,b'',b'')):
            archive=Path(folder)/'fixture.dump';archive.write_bytes(b'fixture')
            with self.assertRaises(RuntimeError):backup.captured_migration_hash('disposable',archive)


class DisposableProducerTests(unittest.TestCase):
    def test_actual_V42_and_V43_captures_and_strict_tamper_gates(self):
        windowless_jobs.install_windowless_children()
        root=Path(tempfile.mkdtemp(prefix='stockflow-producer-fixtures-'))
        data=backup.protected(root/'archives',create=True)
        secret_dir=backup.protected(root/'secrets',create=True)
        for name in ['admin','migration','runtime']:
            (secret_dir/name).write_text(secrets.token_urlsafe(32));(secret_dir/name).chmod(0o444)
        init=root/'init-roles.sh';init.write_bytes((backup.ROOT/'deployment/postgres/init-roles.sh').read_bytes().replace(b'\r\n',b'\n'))
        name='stockflow-prod-producer-test-'+secrets.token_hex(6)
        pg=locked()['postgres'];cid=None
        def run(args,input=None):
            p=subprocess.run(args,input=input,capture_output=True,timeout=180)
            if p.returncode:raise RuntimeError('Disposable producer fixture command failed; private output withheld')
            return p.stdout
        def sql(query):return run(['docker','exec','-i',cid,'psql','-U','postgres','-d','stockflow','-X','-qAt','-v','ON_ERROR_STOP=1'],query.encode())
        try:
            self.assertEqual(json.loads(run(['docker','image','inspect',pg['image']]))[0]['Id'],pg['id'])
            args=['docker','run','-d','--name',name,'--network','none','--log-driver','none',
                  '--label','com.docker.compose.project='+name,'--label','com.docker.compose.service=postgres',
                  '--memory','384m','--cpus','1','--read-only','--security-opt','no-new-privileges:true',
                  '--tmpfs','/var/lib/postgresql/data:rw,nosuid,size=192m','--tmpfs','/var/run/postgresql:rw,size=16m','--tmpfs','/tmp:rw,size=32m',
                  '-e','POSTGRES_DB=stockflow','-e','POSTGRES_USER=postgres','-e','POSTGRES_PASSWORD_FILE=/run/secrets/db-admin-password',
                  '-e','POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale-provider=icu --icu-locale=und']
            for source,target in [('admin','db-admin-password'),('migration','db-migration-password'),('runtime','db-runtime-password')]:
                args+=['--mount',f'type=bind,src={secret_dir/source},dst=/run/secrets/{target},readonly']
            args+=['--mount',f'type=bind,src={init},dst=/docker-entrypoint-initdb.d/10-stockflow-roles.sh,readonly',pg['image'],
                   '-c','shared_buffers=32MB','-c','log_statement=none','-c','log_min_error_statement=panic']
            cid=run(args).decode().strip()
            for _ in range(45):
                p=subprocess.run(['docker','exec',cid,'pg_isready','-h','127.0.0.1','-U','postgres','-d','stockflow'],capture_output=True)
                if p.returncode==0:break
                time.sleep(1)
            else:raise RuntimeError('Disposable PostgreSQL readiness failed')
            # The current candidate's migrations, with a test-only Flyway target.
            source=(backup.ROOT/'deployment/migration/Migrate.java').read_text()
            needle='type.getMethod("cleanDisabled", boolean.class).invoke(config, true);'
            self.assertEqual(source.count(needle),1)
            (root/'Migrate.java').write_text(source.replace(needle,needle+'\n                type.getMethod("target", String.class).invoke(config, System.getenv("FIXTURE_TARGET"));'))
            run(['docker','run','--rm','--network','none','--user','0:0','--entrypoint','sh','--mount',f'type=bind,src={root},dst=/fixture','stockflow-task16-review:backend','-c','cp /app/app.jar /fixture/app.jar; chmod 0444 /fixture/app.jar'])
            run(['docker','run','--rm','--network','none','--entrypoint','javac','--mount',f'type=bind,src={root},dst=/fixture','stockflow-task16-review:build-migrator','--release','21','-d','/fixture','/fixture/Migrate.java'])
            def migrate(target):
                run(['docker','run','--rm','--network','container:'+cid,'--read-only','--tmpfs','/tmp:rw,size=128m',
                     '--mount',f'type=bind,src={root},dst=/fixture,readonly','--mount',f'type=bind,src={root/"app.jar"},dst=/app/app.jar,readonly',
                     '--mount',f'type=bind,src={secret_dir/"migration"},dst=/migration-password,readonly',
                     '-e','DB_URL=jdbc:postgresql://127.0.0.1:5432/stockflow','-e','DB_USERNAME=stockflow_migrator','-e','DB_PASSWORD_FILE=/migration-password',
                     '-e','FIXTURE_TARGET='+str(target),'--entrypoint','java','stockflow-task16-review:backend','-cp','/fixture','Migrate'])
            migrate(42);backup.provision_reader(cid)
            sql("INSERT INTO units(code,name) VALUES ('PRODUCER-FIXTURE','Synthetic unit');")
            m42,_=backup.backup(cid,data);v42=json.loads(m42.read_text())
            self.assertEqual(v42['migration_sha256'],backup.migration_hash_from_history(history(42)))
            self.assertNotEqual(v42['migration_sha256'],backup.migration_hash())
            passwords=backup.protected(root/'passphrases',create=True);password=passwords/'fixture';password.write_text(secrets.token_urlsafe(32));password.chmod(0o400)
            keys=root/'keys';cms.keygen(keys,password)
            sealed,envelope=cms.seal(m42,keys/'recovery.crt',keys/'recovery.key',password)
            target42=root/'source42';inventory=target42/'backend/src/main/resources/db/migration';inventory.mkdir(parents=True)
            for p in (backup.ROOT/'backend/src/main/resources/db/migration').glob('*.sql'):
                if int(p.name.split('__')[0][1:])<=42:shutil.copyfile(p,inventory/p.name)
            with patch.object(backup,'ROOT',target42):
                cms.unseal(sealed,root/'valid42',keys/'recovery.key',password,keys/'recovery.crt')
            with self.assertRaises(ValueError):cms.unseal(sealed,root/'wrong43',keys/'recovery.key',password,keys/'recovery.crt')
            cipher=sealed.parent/envelope['ciphertext'];original=cipher.read_bytes();cipher.write_bytes(original[:-1]+bytes([original[-1]^1]))
            altered=dict(envelope,sha256=cms.sha(cipher));changed=sealed.parent/'tampered.sealed.json';changed.write_text(json.dumps(altered))
            with self.assertRaises((ValueError,RuntimeError)):cms.unseal(changed,root/'tampered',keys/'recovery.key',password,keys/'recovery.crt',authentication_only=True)
            cipher.write_bytes(original)
            migrate(43);m43,_=backup.backup(cid,data);self.assertEqual(json.loads(m43.read_text())['migration_sha256'],backup.migration_hash())
            sealed43,_=cms.seal(m43,keys/'recovery.crt',keys/'recovery.key',password)
            verified43=cms.unseal(sealed43,root/'valid43',keys/'recovery.key',password,keys/'recovery.crt')
            self.assertEqual(json.loads(verified43.read_text())['migration_sha256'],backup.migration_hash())
            with patch.object(backup,'ROOT',target42):
                with self.assertRaises(ValueError):backup.verify(m43)
            sql("UPDATE flyway_schema_history SET checksum=checksum+1 WHERE version='43';")
            manifests=set(data.glob('*.json'))
            with self.assertRaises(ValueError):backup.backup(cid,data)
            self.assertEqual(set(data.glob('*.json')),manifests)
        finally:
            if cid:
                item=json.loads(run(['docker','inspect',cid]))[0]
                self.assertEqual(item['Config']['Labels']['com.docker.compose.project'],name)
                self.assertEqual(item['Name'],'/'+name)
                run(['docker','stop','--time','10',cid]);run(['docker','rm',cid])


if __name__=='__main__':unittest.main()
