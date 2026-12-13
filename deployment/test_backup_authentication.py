"""Disposable CMS fixtures only: no database, owner backups or live jobs."""
import json
from pathlib import Path
import secrets
import shutil
import tempfile
import unittest
from unittest.mock import patch

import backup
import backup_crypto as cms
import windowless_jobs


class HistoricalAuthenticationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        windowless_jobs.install_windowless_children()
        cls.root = Path(tempfile.mkdtemp(prefix='stockflow-backup-auth-fixtures-'))
        cls.target42 = cls.root/'source42'
        migrations = cls.target42/'backend/src/main/resources/db/migration'
        migrations.mkdir(parents=True)
        for p in (backup.ROOT/'backend/src/main/resources/db/migration').glob('*.sql'):
            if int(p.name.split('__')[0][1:]) <= 42:
                shutil.copyfile(p, migrations/p.name)
        passwords = backup.protected(cls.root/'passphrases', create=True)
        cls.password = passwords/'fixture-password'
        cls.password.write_text(secrets.token_urlsafe(32)); cls.password.chmod(0o400)
        cls.keys = cls.root/'keys'
        cms.keygen(cls.keys, cls.password)
        data = backup.protected(cls.root/'data', create=True)
        cls.archive = data/'20261213T000000Z-abcdefabcdef.dump'
        cls.archive.write_bytes(b'disposable synthetic archive bytes; no database content\n'*1024)
        cls.manifest = cls.archive.with_suffix('.json')
        with patch.object(backup, 'ROOT', cls.target42):
            cls.metadata = {'format': 1, 'postgres_major': 16, 'migration_sha256': backup.migration_hash(),
                            'archive': cls.archive.name, 'sha256': cms.sha(cls.archive), 'bytes': cls.archive.stat().st_size}
            cls.manifest.write_text(json.dumps(cls.metadata))
            cls.sealed, cls.envelope = cms.seal(cls.manifest, cls.keys/'recovery.crt', cls.keys/'recovery.key', cls.password)
        cls.source_hashes = {p: cms.sha(p) for p in [cls.archive, cls.manifest, cls.sealed, data/cls.envelope['ciphertext']]}

    def authenticate(self, sealed=None, strict=False):
        target = self.root/('output-'+secrets.token_hex(8))
        self.last_target = target
        return cms.unseal(sealed or self.sealed, target, self.keys/'recovery.key', self.password,
                          self.keys/'recovery.crt', authentication_only=not strict)

    def altered(self, change, ciphertext=None):
        data = backup.protected(self.root/('altered-'+secrets.token_hex(8)), create=True)
        value = json.loads(self.sealed.read_text())
        target = data/value['ciphertext']
        target.write_bytes(ciphertext if ciphertext is not None else (self.sealed.parent/value['ciphertext']).read_bytes())
        change(value, target)
        sealed = data/self.sealed.name; sealed.write_text(json.dumps(value))
        return sealed

    def test_V42_authenticates_with_V43_working_copy_without_changing_sources(self):
        self.assertTrue((backup.ROOT/'backend/src/main/resources/db/migration/V43__add_user_preferences.sql').is_file())
        self.assertNotEqual(self.metadata['migration_sha256'], backup.migration_hash())
        authenticated = self.authenticate()
        self.assertEqual(cms.sha(authenticated.with_suffix('.dump')), self.metadata['sha256'])
        self.assertEqual(json.loads(authenticated.read_text()), self.metadata)
        self.assertEqual({p: cms.sha(p) for p in self.source_hashes}, self.source_hashes)

    def test_strict_unseal_still_rejects_incompatible_target(self):
        with self.assertRaisesRegex(ValueError, 'Incompatible archive'):
            self.authenticate(strict=True)
        self.assertFalse(self.last_target.exists())

    def test_restore_gate_rejects_before_any_database_command(self):
        authenticated = self.authenticate()
        with patch.object(backup, 'guard'), patch.object(backup, 'sql') as sql:
            with self.assertRaisesRegex(ValueError, 'Incompatible archive'):
                backup.restore('disposable-not-a-real-container', authenticated, 'sf_recovery_abcdefabcdef')
            sql.assert_not_called()
        with patch.object(backup, 'ROOT', self.target42):
            self.assertEqual(backup.verify(authenticated)[1], self.metadata)

    def test_tampered_ciphertext_rejected_even_with_recomputed_outer_hash(self):
        data = (self.sealed.parent/self.envelope['ciphertext']).read_bytes()
        tampered = data[:-1]+bytes([data[-1]^1])
        sealed = self.altered(lambda v, p: v.update(sha256=cms.sha(p)), tampered)
        with self.assertRaises((RuntimeError, ValueError)):
            self.authenticate(sealed)

    def test_outer_manifest_cannot_replace_signed_inner_manifest(self):
        sealed = self.altered(lambda v, p: v['backup_manifest'].update(sha256='0'*64))
        with self.assertRaisesRegex(ValueError, 'Unauthenticated manifest'):
            self.authenticate(sealed)

    def test_unknown_or_malformed_metadata_is_not_accepted(self):
        for change in [lambda v, p: v.update(unrecognized=True),
                       lambda v, p: v['backup_manifest'].update(unrecognized=True),
                       lambda v, p: v['backup_manifest'].update(migration_sha256='f'*64),
                       lambda v, p: v['backup_manifest'].update(postgres_major=17),
                       lambda v, p: v['backup_manifest'].update(bytes=True),
                       lambda v, p: v['backup_manifest'].update(format=True)]:
            with self.subTest(change=change):
                with self.assertRaises(ValueError):
                    self.authenticate(self.altered(change))

    def test_signed_archive_with_incorrect_content_hash_is_rejected(self):
        data = backup.protected(self.root/('signed-bad-'+secrets.token_hex(8)), create=True)
        archive = data/self.archive.name; archive.write_bytes(b'different synthetic bytes')
        manifest = data/self.manifest.name; manifest.write_text(json.dumps(self.metadata))
        ciphertext = data/self.envelope['ciphertext']
        # Deliberately sign an inconsistent NEW fixture; never alter a real archive.
        cms.crypto([(data,'/backup',False),(self.keys/'recovery.crt','/recipient.crt',True),
                    (self.keys/'recovery.key','/key',True),(self.password,'/passphrase',True)],
                   'set -o pipefail; tar -C /backup -cf - '+archive.name+' '+manifest.name+' | '
                   'openssl cms -sign -stream -binary -nodetach -nosmimecap -md sha256 -signer /recipient.crt -inkey /key -passin file:/passphrase -outform DER | '
                   'openssl cms -encrypt -stream -binary -aes-256-gcm -outform DER -out /backup/'+ciphertext.name+' -recip /recipient.crt -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256')
        value = dict(self.envelope, bytes=ciphertext.stat().st_size, sha256=cms.sha(ciphertext))
        sealed = data/self.sealed.name; sealed.write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, 'Decrypted archive integrity mismatch'):
            self.authenticate(sealed)


if __name__ == '__main__':
    unittest.main()
