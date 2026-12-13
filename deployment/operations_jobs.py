"""Current-user demo jobs. Reuses guarded backup/CMS/monitor implementations.

No scheduler installation, secret provisioning, recovery cutover or external sender.
Exit 2 is an operator alert. Never prints exception text or configuration values.
"""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import ssl
import subprocess
import time

import backup as database
import backup_crypto as cms
import monitor
from preflight import load_configuration


def now():
    return datetime.now(timezone.utc)


def stamp():
    return now().isoformat()


def atomic(path, value):
    """Same-directory replacement; a failed write cannot publish partial success."""
    path = Path(path)
    if path.is_symlink():
        raise ValueError('Unsafe status path')
    part = path.with_name(path.name + '.' + secrets.token_hex(6) + '.partial')
    with part.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(part, path)


@contextmanager
def exclusive(folder, name='backup-job.lock'):
    if not re.fullmatch(r'(?:backup-job|record-(?:backup|monitor|watchdog))\.lock', name):
        raise ValueError('Invalid lock identity')
    lock = Path(folder) / name
    with lock.open('x', encoding='ascii') as stream:
        stream.write(json.dumps({'pid': os.getpid(), 'started_utc': stamp()}))
        stream.flush()
        os.fsync(stream.fileno())
    try:
        yield
    finally:
        # Stale locks after termination require operator investigation, never auto-break.
        lock.unlink()


def configuration(path):
    path = Path(path).absolute()
    database.protected(path.parent)
    if path.is_symlink():
        raise ValueError('Unsafe job configuration')
    c = json.loads(path.read_text(encoding='utf-8'))
    required = {'schema', 'env_file', 'container', 'database', 'state', 'work',
                'encrypted', 'certificate', 'certificate_sha256', 'key', 'password_file',
                'keep', 'backup_max_age_hours', 'tls_warning_hours'}
    if set(c) not in (required, required | {'retention_mode'}) or c['schema'] != 1:
        raise ValueError('Unexpected configuration shape')
    if c.get('retention_mode', 'preserve') not in ('preserve', 'bounded'):
        raise ValueError('Unknown retention mode')
    if not re.fullmatch(r'[a-f0-9]{64}', c['container']):
        raise ValueError('Exact container identity required')
    database.source_database(c['database'])
    for name, lower, upper in [('keep', 2, 90), ('backup_max_age_hours', 1, 168),
                               ('tls_warning_hours', 24, 720)]:
        if type(c[name]) is not int or not lower <= c[name] <= upper:
            raise ValueError('Unbounded job policy')
    values = load_configuration(c['env_file'])
    if not re.fullmatch(r'stockflow-prod-demo-[a-f0-9]{12}', values['PROD_PROJECT_NAME']):
        raise ValueError('Only the approved synthetic demo is supported')
    directories = [database.protected(c[name]) for name in ('state', 'work', 'encrypted')]
    for name in ('certificate', 'key', 'password_file'):
        p = Path(c[name]).absolute()
        database.protected(p.parent)
        if p.is_symlink() or not p.is_file():
            raise ValueError('Protected crypto input required')
        directories.append(p.parent)
    # Certificate may accompany its encrypted key, but never ciphertext/plaintext.
    data_dirs = directories[:3]
    if any(a == b or a.is_relative_to(b) or b.is_relative_to(a)
           for i, a in enumerate(data_dirs) for b in data_dirs[i+1:]):
        raise ValueError('Separate operational directories required')
    for secret_dir in directories[3:]:
        if any(secret_dir == d or secret_dir.is_relative_to(d) or d.is_relative_to(secret_dir)
               for d in data_dirs):
            raise ValueError('Separate data and key custody paths required')
    if directories[-1] == directories[-2]:
        raise ValueError('Key and passphrase need separate directories')
    if not re.fullmatch(r'[a-f0-9]{64}', c['certificate_sha256']) or cms.sha(c['certificate']) != c['certificate_sha256']:
        raise ValueError('Recovery certificate identity changed')
    c['project'] = values['PROD_PROJECT_NAME']
    c['tls_files'] = [values['PROD_TLS_CERT_FILE'], values['PROD_TLS_CA_FILE']]
    c['lineage'] = hashlib.sha256((c['project']+'|'+c['container']+'|'+c['database']+'|'+c['certificate_sha256']).encode()).hexdigest()
    return c


def ledger(c):
    path = Path(c['state']) / 'generations.json'
    if not path.exists():
        return {'schema': 1, 'lineage': c['lineage'], 'generations': []}
    if path.is_symlink():
        raise ValueError('Unsafe ledger')
    value = json.loads(path.read_text())
    if value.get('schema') != 1 or value.get('lineage') != c['lineage'] or not isinstance(value.get('generations'), list):
        raise ValueError('Backup lineage mismatch')
    seen = set()
    for entry in value['generations']:
        name = entry['manifest']
        if not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.sealed\.json', name) or name in seen:
            raise ValueError('Invalid generation identity')
        if not re.fullmatch(r'[a-f0-9]{64}', entry['sha256']):
            raise ValueError('Invalid generation digest')
        datetime.fromisoformat(entry['snapshot_utc'])
        seen.add(name)
    return value


def clean_scratch(c, folder):
    """Only new direct-child job scratch; no recursive delete or owner backups."""
    folder = Path(folder).absolute()
    root = Path(c['work']).absolute()
    if folder.parent != root or folder.is_symlink() or not re.fullmatch(r'job-[a-f0-9]{24}', folder.name):
        raise ValueError('Scratch ownership mismatch')
    files = list(folder.iterdir())
    if any(p.is_symlink() or not p.is_file() or not
           (p.name == '.storage-policy' or re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.(?:dump(?:\.cms)?|json|sealed\.json)', p.name))
           for p in files):
        raise ValueError('Unexpected scratch content retained')
    for p in files:
        p.chmod(0o600)
        p.unlink()
    folder.rmdir()


def scratch(c):
    return database.protected(Path(c['work']) / ('job-' + secrets.token_hex(12)), create=True)


def authenticate(c, manifest):
    target = scratch(c)
    cms.unseal(manifest, target / 'authenticated', c['key'], c['password_file'], c['certificate'], authentication_only=True)
    # unseal requires a NEW destination; clean only the exact output we requested.
    authenticated = target / 'authenticated'
    for p in authenticated.iterdir():
        if p.is_symlink() or not p.is_file() or not (p.name == '.storage-policy' or re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.(?:dump|json)', p.name)):
            raise ValueError('Unexpected authentication output')
    for p in authenticated.iterdir():
        p.chmod(0o600)
        p.unlink()
    authenticated.rmdir()
    clean_scratch(c, target)


def encrypted_pair(c, entry):
    manifest = Path(c['encrypted']) / entry['manifest']
    if manifest.is_symlink() or cms.sha(manifest) != entry['sha256']:
        raise ValueError('Encrypted manifest corrupted')
    envelope = json.loads(manifest.read_text())
    filename = manifest.name.replace('.sealed.json', '.dump.cms')
    if envelope.get('ciphertext') != filename:
        raise ValueError('Ciphertext identity mismatch')
    ciphertext = manifest.with_name(filename)
    if ciphertext.is_symlink() or cms.sha(ciphertext) != envelope['sha256'] or ciphertext.stat().st_size != envelope['bytes']:
        raise ValueError('Encrypted archive corrupted')
    return manifest, ciphertext


def backup_job(c):
    with exclusive(c['state']):
        value = ledger(c)
        item = database.guard(c['container'])
        if item['Id'] != c['container'] or item['Config']['Labels']['com.docker.compose.project'] != c['project']:
            raise ValueError('Backup target changed')
        atomic(Path(c['state'])/'backup-latest.json', {'status': 'RUNNING', 'time': stamp(), 'alerts': []})
        work = scratch(c)
        manifest, metadata = database.backup(c['container'], work, c['database'])
        database.verify(manifest)
        sealed, envelope = cms.seal(manifest, c['certificate'], c['key'], c['password_file'])
        for source in (Path(work)/envelope['ciphertext'], sealed):
            destination = Path(c['encrypted'])/source.name
            # Refuse overwrite; interrupted/unregistered generations are retained.
            with source.open('rb') as src, destination.open('xb') as dst:
                shutil.copyfileobj(src, dst)
                dst.flush()
                os.fsync(dst.fileno())
        copied = Path(c['encrypted']) / sealed.name
        authenticate(c, copied)
        entry = {'manifest': copied.name, 'sha256': cms.sha(copied),
                 'snapshot_utc': datetime.strptime(metadata['snapshot_started_utc'], '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc).isoformat(),
                 'authenticated_utc': stamp()}
        value['generations'].append(entry)
        # Authenticate EVERY registered generation before any retention deletion.
        for old in value['generations']:
            path, _ = encrypted_pair(c, old)
            authenticate(c, path)
        atomic(Path(c['state'])/'generations.json', value)
        ordered = sorted(value['generations'], key=lambda e: e['snapshot_utc'], reverse=True)
        # Existing and legacy configs preserve all archives by default. Bounded
        # deletion requires an explicit policy choice, never an implicit keep count.
        eligible = ordered[c['keep']:] if c.get('retention_mode', 'preserve') == 'bounded' else []
        for old in eligible:
            path, ciphertext = encrypted_pair(c, old)
            ciphertext.unlink()
            path.unlink()
            value['generations'].remove(old)
            atomic(Path(c['state'])/'generations.json', value)
        clean_scratch(c, work)
        return {'status': 'PASS', 'time': stamp(), 'alerts': [], 'retained': len(value['generations']),
                'retention_mode': c.get('retention_mode', 'preserve')}


def watchdog(c):
    alerts = []
    try:
        value = ledger(c)
        if not value['generations']:
            alerts.append('BACKUP_MISSING')
        else:
            for entry in value['generations']:
                encrypted_pair(c, entry)
            newest = max(datetime.fromisoformat(e['snapshot_utc']) for e in value['generations'])
            age = (now()-newest).total_seconds()
            if age < 0 or age >= c['backup_max_age_hours']*3600:
                alerts.append('BACKUP_LATE_OR_CLOCK_INVALID')
    except Exception:
        alerts.append('BACKUP_CORRUPT_OR_UNREADABLE')
    for cert in c['tls_files']:
        try:
            decoded = ssl._ssl._test_decode_cert(cert)
            remaining = ssl.cert_time_to_seconds(decoded['notAfter'])-time.time()
            if remaining <= 0:
                alerts.append('TLS_EXPIRED')
            elif remaining <= c['tls_warning_hours']*3600:
                alerts.append('TLS_EXPIRING')
        except Exception:
            alerts.append('TLS_UNREADABLE')
    latest = Path(c['state'])/'backup-latest.json'
    if latest.exists():
        try:
            status = json.loads(latest.read_text())
            if status['status'] == 'FAIL':
                alerts.append('BACKUP_JOB_FAILED')
            elif status['status'] == 'RUNNING' and (now()-datetime.fromisoformat(status['time'])).total_seconds()>3600:
                alerts.append('BACKUP_JOB_INTERRUPTED_OR_STALLED')
        except Exception:
            alerts.append('BACKUP_STATUS_UNREADABLE')
    if shutil.disk_usage(c['work']).free < 2*1024**3 or shutil.disk_usage(c['encrypted']).free < 2*1024**3:
        alerts.append('DISK_LOW')
    return {'status': 'ALERT' if alerts else 'PASS', 'time': stamp(), 'alerts': sorted(set(alerts)),
            'scope': 'same-host integrity/age/expiry only; no offline or independent-host proof'}


def notify_operator(action):
    """Existing local Windows event source only; no registration or external sender."""
    if action not in ('backup','watchdog','monitor'):
        raise ValueError('Unknown alert category')
    if os.name != 'nt':
        return 'LOCAL_RECORD_ONLY'
    script = "$ErrorActionPreference='Stop'; Write-EventLog -LogName 'Windows PowerShell' -Source 'PowerShell' -EntryType Warning -EventId 114 -Message 'StockFlow Task13 demo: " + action + " job requires operator review. Inspect the protected job status and Task Scheduler result.'"
    try:
        result = subprocess.run(['powershell','-NoProfile','-NonInteractive','-Command',script],capture_output=True,timeout=15)
        return 'WINDOWS_EVENT_WRITTEN' if result.returncode == 0 else 'LOCAL_RECORD_ONLY_EVENT_FAILED'
    except Exception:
        return 'LOCAL_RECORD_ONLY_EVENT_FAILED'


def execute(action, config):
    c = configuration(config)
    try:
        if action == 'backup':
            result = backup_job(c)
        elif action == 'watchdog':
            result = watchdog(c)
        else:
            sample = monitor.sample(c['env_file'])
            state_file = Path(c['state'])/'monitor-previous.json'
            previous = json.loads(state_file.read_text()) if state_file.exists() else None
            alerts = monitor.evaluate(sample, previous, monitor.thresholds(None))
            atomic(state_file, sample)
            result = {'status': 'ALERT' if alerts else 'PASS', 'time': stamp(), 'alerts': alerts}
    except Exception:
        result = {'status': 'FAIL', 'time': stamp(), 'alerts': [action.upper()+'_JOB_FAILED']}
    with exclusive(c['state'], 'record-'+action+'.lock'):
        history_path = Path(c['state'])/(action+'-history.json')
        if history_path.is_symlink():
            raise ValueError('Unsafe history path')
        history = json.loads(history_path.read_text()) if history_path.exists() else []
        if not isinstance(history, list) or len(history) > 100:
            raise ValueError('Invalid bounded job history')
        # Notify on transition; status/history and exit 2 remain authoritative.
        if result['status'] != 'PASS' and (not history or history[-1]['status'] == 'PASS'):
            result['notification'] = notify_operator(action)
        atomic(history_path, (history+[result])[-100:])
        atomic(Path(c['state'])/(action+'-latest.json'), result)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['backup', 'watchdog', 'monitor'])
    parser.add_argument('--config', required=True)
    args = parser.parse_args()
    try:
        result = execute(args.action, args.config)
        print(json.dumps(result))
        raise SystemExit(0 if result['status'] == 'PASS' else 2)
    except Exception:
        print('{"status":"FAIL","alerts":["JOB_CONFIGURATION_OR_RECORD_FAILED"]}')
        raise SystemExit(2)
