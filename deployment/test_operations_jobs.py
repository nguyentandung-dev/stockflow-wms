"""Offline orchestration fixtures. These do NOT certify OpenSSL or PostgreSQL."""
from datetime import timedelta
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import operations_jobs as jobs


class JobTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='stockflow-job-fixtures-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in ['state', 'work', 'encrypted', 'keys', 'passphrases']:
            (self.root/name).mkdir()
        self.c = {name: str(self.root/name) for name in ['state', 'work', 'encrypted']}
        self.c.update(container='a'*64, project='stockflow-prod-demo-123456789abc', database='stockflow',
                      certificate=str(self.root/'keys/cert'), key=str(self.root/'keys/key'),
                      password_file=str(self.root/'passphrases/pass'), lineage='b'*64,
                      keep=2, backup_max_age_hours=24, tls_warning_hours=48, tls_files=['leaf', 'ca'])
        self.sequence = 0
        self.patches = [
            patch.object(jobs, 'notify_operator', return_value='OFFLINE_FIXTURE_NO_NOTIFICATION'),
            patch.object(jobs.database, 'protected', self.protected),
            patch.object(jobs.database, 'guard', return_value={'Id': self.c['container'], 'Config': {'Labels': {'com.docker.compose.project': self.c['project']}}}),
            patch.object(jobs.database, 'backup', self.backup),
            patch.object(jobs.database, 'verify', return_value=None),
            patch.object(jobs.cms, 'seal', self.seal),
            patch.object(jobs.cms, 'unseal', self.unseal),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)

    def protected(self, path, create=False):
        path = Path(path)
        if create:
            path.mkdir(parents=True, exist_ok=False)
        return path

    def backup(self, container, work, database):
        self.sequence += 1
        stem = '20261212T030000Z-' + format(self.sequence, '012x')
        manifest = work/(stem+'.json')
        (work/(stem+'.dump')).write_bytes(b'synthetic fixture only')
        value = {'snapshot_started_utc': '20261212T030000Z'}
        manifest.write_text(json.dumps(value))
        return manifest, value

    def seal(self, manifest, *args):
        ciphertext = manifest.with_suffix('.dump.cms')
        ciphertext.write_bytes(b'fake cipher; mock only')
        sealed = manifest.with_name(manifest.stem+'.sealed.json')
        value = {'ciphertext': ciphertext.name, 'bytes': ciphertext.stat().st_size, 'sha256': jobs.cms.sha(ciphertext)}
        sealed.write_text(json.dumps(value))
        return sealed, value

    def unseal(self, manifest, target, *args, **kwargs):
        self.assertIs(kwargs.get('authentication_only'), True)
        target.mkdir()
        (target/'20261212T030000Z-000000000001.dump').write_bytes(b'authenticated fixture')
        (target/'20261212T030000Z-000000000001.json').write_text('{}')

    def test_success_records_authenticated_copy_and_cleans_only_new_scratch(self):
        self.assertEqual(jobs.backup_job(self.c)['status'], 'PASS')
        self.assertEqual(len(jobs.ledger(self.c)['generations']), 1)
        self.assertEqual(list((self.root/'work').iterdir()), [])

    def test_overlap_refused_and_original_lock_preserved(self):
        with jobs.exclusive(self.c['state']):
            with self.assertRaises(FileExistsError):
                jobs.backup_job(self.c)
            self.assertTrue((self.root/'state/backup-job.lock').exists())

    def test_target_mismatch_refused_before_dump(self):
        with patch.object(jobs.database, 'guard', return_value={'Id': 'c'*64, 'Config': {'Labels': {'com.docker.compose.project': self.c['project']}}}):
            with self.assertRaises(ValueError):
                jobs.backup_job(self.c)
        self.assertEqual(self.sequence, 0)

    def test_seal_failure_preserves_existing_generations_and_plaintext_evidence(self):
        jobs.backup_job(self.c)
        before = (self.root/'state/generations.json').read_bytes()
        with patch.object(jobs.cms, 'seal', side_effect=RuntimeError('private sentinel')):
            with self.assertRaises(RuntimeError):
                jobs.backup_job(self.c)
        self.assertEqual((self.root/'state/generations.json').read_bytes(), before)
        self.assertTrue(list((self.root/'work').rglob('*.dump')))

    def test_authentication_failure_never_publishes_success(self):
        with patch.object(jobs.cms, 'unseal', side_effect=ValueError('bad key')):
            with self.assertRaises(ValueError):
                jobs.backup_job(self.c)
        self.assertFalse((self.root/'state/generations.json').exists())

    def test_retention_authenticates_old_and_new_before_pruning(self):
        self.c['retention_mode'] = 'bounded'
        calls = []
        with patch.object(jobs, 'authenticate', side_effect=lambda c, path: calls.append(path.name)):
            for _ in range(3):
                jobs.backup_job(self.c)
        self.assertEqual(len(jobs.ledger(self.c)['generations']), 2)
        self.assertEqual(len(list((self.root/'encrypted').glob('*.dump.cms'))), 2)
        self.assertGreaterEqual(len(calls), 9)

    def test_legacy_config_preserves_every_existing_generation_beyond_keep(self):
        for _ in range(4):
            result = jobs.backup_job(self.c)
        self.assertEqual(result['retention_mode'], 'preserve')
        self.assertEqual(len(jobs.ledger(self.c)['generations']), 4)
        self.assertEqual(len(list((self.root/'encrypted').glob('*.dump.cms'))), 4)

    def test_explicit_preserve_never_prunes(self):
        self.c['retention_mode'] = 'preserve'
        for _ in range(3):
            jobs.backup_job(self.c)
        self.assertEqual(len(jobs.ledger(self.c)['generations']), 3)

    def test_invalid_retention_mode_refused(self):
        with self.assertRaises(ValueError):
            jobs.configuration(self.configured(retention_mode='delete-all'))

    def test_corrupt_old_generation_prevents_all_retention(self):
        for _ in range(2):
            jobs.backup_job(self.c)
        old = jobs.ledger(self.c)['generations'][0]
        (self.root/'encrypted'/old['manifest'].replace('.sealed.json', '.dump.cms')).write_bytes(b'corrupt')
        with self.assertRaises(ValueError):
            jobs.backup_job(self.c)
        self.assertEqual(len(list((self.root/'encrypted').glob('*.dump.cms'))), 3)
        self.assertEqual(len(jobs.ledger(self.c)['generations']), 2)

    def test_unknown_archive_is_never_adopted_or_removed(self):
        unknown = self.root/'encrypted/unregistered.dump.cms'
        unknown.write_bytes(b'preserve')
        for _ in range(3):
            jobs.backup_job(self.c)
        self.assertEqual(unknown.read_bytes(), b'preserve')

    def test_ledger_lineage_mismatch_refused(self):
        jobs.backup_job(self.c)
        with self.assertRaises(ValueError):
            jobs.ledger(dict(self.c, lineage='c'*64))

    def test_ledger_path_traversal_refused(self):
        jobs.atomic(self.root/'state/generations.json', {'schema': 1, 'lineage': self.c['lineage'],
            'generations': [{'manifest': '../outside', 'sha256': 'a'*64, 'snapshot_utc': jobs.stamp()}]})
        with self.assertRaises(ValueError):
            jobs.ledger(self.c)

    def watch(self):
        with patch.object(jobs.ssl._ssl, '_test_decode_cert', return_value={'notAfter': 'Dec 31 23:59:59 2099 GMT'}):
            return jobs.watchdog(self.c)['alerts']

    def test_no_backup_is_alert(self):
        self.assertIn('BACKUP_MISSING', self.watch())

    def test_old_snapshot_is_late_even_when_recently_authenticated(self):
        jobs.backup_job(self.c)
        value = jobs.ledger(self.c)
        value['generations'][0]['snapshot_utc'] = (jobs.now()-timedelta(hours=25)).isoformat()
        jobs.atomic(self.root/'state/generations.json', value)
        self.assertIn('BACKUP_LATE_OR_CLOCK_INVALID', self.watch())

    def test_future_clock_is_alert(self):
        jobs.backup_job(self.c)
        value = jobs.ledger(self.c)
        value['generations'][0]['snapshot_utc'] = (jobs.now()+timedelta(hours=1)).isoformat()
        jobs.atomic(self.root/'state/generations.json', value)
        self.assertIn('BACKUP_LATE_OR_CLOCK_INVALID', self.watch())

    def test_corruption_alert(self):
        jobs.backup_job(self.c)
        next((self.root/'encrypted').glob('*.dump.cms')).write_bytes(b'changed')
        self.assertIn('BACKUP_CORRUPT_OR_UNREADABLE', self.watch())

    def test_failed_and_stalled_jobs_alert(self):
        path = self.root/'state/backup-latest.json'
        jobs.atomic(path, {'status': 'FAIL', 'time': jobs.stamp()})
        self.assertIn('BACKUP_JOB_FAILED', self.watch())
        jobs.atomic(path, {'status': 'RUNNING', 'time': (jobs.now()-timedelta(hours=2)).isoformat()})
        self.assertIn('BACKUP_JOB_INTERRUPTED_OR_STALLED', self.watch())

    def test_expired_and_unreadable_tls_alerts(self):
        with patch.object(jobs.ssl._ssl, '_test_decode_cert', return_value={'notAfter': 'Jan 1 00:00:00 2020 GMT'}):
            self.assertIn('TLS_EXPIRED', jobs.watchdog(self.c)['alerts'])
        with patch.object(jobs.ssl._ssl, '_test_decode_cert', side_effect=OSError()):
            self.assertIn('TLS_UNREADABLE', jobs.watchdog(self.c)['alerts'])

    def test_expiring_tls_alert(self):
        with patch.object(jobs.ssl._ssl, '_test_decode_cert', return_value={'notAfter': 'ignored'}), patch.object(jobs.ssl, 'cert_time_to_seconds', return_value=jobs.time.time()+3600):
            self.assertIn('TLS_EXPIRING', jobs.watchdog(self.c)['alerts'])

    def test_disk_pressure_alert(self):
        with patch.object(jobs.shutil, 'disk_usage', return_value=type('Disk', (), {'free': 100})()):
            self.assertIn('DISK_LOW', self.watch())

    def test_scratch_cleanup_cannot_delete_unknown_files(self):
        work = jobs.scratch(self.c)
        (work/'owner.txt').write_text('preserve')
        with self.assertRaises(ValueError):
            jobs.clean_scratch(self.c, work)
        self.assertTrue((work/'owner.txt').exists())

    def test_scratch_cleanup_rejects_outside_directory(self):
        with self.assertRaises(ValueError):
            jobs.clean_scratch(self.c, self.root/'keys')

    def test_failure_output_withholds_exception_text(self):
        with patch.object(jobs, 'configuration', return_value=self.c), patch.object(jobs, 'backup_job', side_effect=RuntimeError('private sentinel')):
            result = jobs.execute('backup', 'unused')
        self.assertEqual(result['status'], 'FAIL')
        self.assertNotIn('sentinel', json.dumps(result))

    def test_history_retains_failure_after_success_and_is_bounded(self):
        history = [{'status':'PASS'} for _ in range(99)]
        jobs.atomic(self.root/'state/backup-history.json', history)
        with patch.object(jobs, 'configuration', return_value=self.c):
            with patch.object(jobs, 'backup_job', side_effect=RuntimeError('private')):
                jobs.execute('backup', 'unused')
            with patch.object(jobs, 'backup_job', return_value={'status':'PASS','alerts':[]}):
                jobs.execute('backup', 'unused')
        saved = json.loads((self.root/'state/backup-history.json').read_text())
        self.assertEqual(len(saved), 100)
        self.assertEqual([e['status'] for e in saved[-2:]], ['FAIL','PASS'])

    def test_unknown_record_lock_identity_refused(self):
        with self.assertRaises(ValueError):
            with jobs.exclusive(self.c['state'], '../other'):
                pass

    def configured(self, **changes):
        for path in [self.c['certificate'],self.c['key'],self.c['password_file']]:
            Path(path).write_bytes(b'offline fixture')
        value={k:v for k,v in self.c.items() if k not in ['project','tls_files','lineage']}
        value.update(schema=1,env_file='fixture.env',certificate_sha256=jobs.cms.sha(self.c['certificate']))
        value.update(changes)
        path=self.root/'configuration.json'
        path.write_text(json.dumps(value))
        return path

    def test_unknown_configuration_fields_rejected(self):
        with self.assertRaises(ValueError):
            jobs.configuration(self.configured(extra='unexpected'))

    def test_certificate_pin_mismatch_rejected(self):
        with patch.object(jobs,'load_configuration',return_value={'PROD_PROJECT_NAME':self.c['project']}):
            with self.assertRaises(ValueError):
                jobs.configuration(self.configured(certificate_sha256='0'*64))

    def test_overlapping_storage_rejected(self):
        with patch.object(jobs,'load_configuration',return_value={'PROD_PROJECT_NAME':self.c['project']}):
            with self.assertRaises(ValueError):
                jobs.configuration(self.configured(encrypted=self.c['work']))

    def test_non_demo_project_rejected(self):
        with patch.object(jobs,'load_configuration',return_value={'PROD_PROJECT_NAME':'owner-project'}):
            with self.assertRaises(ValueError):
                jobs.configuration(self.configured())


if __name__ == '__main__':
    unittest.main()
