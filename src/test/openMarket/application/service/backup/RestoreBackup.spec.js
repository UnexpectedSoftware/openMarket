import {expect} from 'chai';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import Backup from '../../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../../openMarket/domain/backup/BackupReason';
import BackupNotFoundError from '../../../../../openMarket/domain/backup/BackupNotFoundError';
import PendingRestore from '../../../../../openMarket/domain/backup/PendingRestore';
import BackupRestoreScheduled from '../../../../../openMarket/domain/event/BackupRestoreScheduled';
import {eventClasses, hydrate} from '../../../../../openMarket/domain/event/registry';
import ErrorCode from '../../../../../openMarket/domain/error/ErrorCode';
import RestoreBackup from '../../../../../openMarket/application/service/backup/RestoreBackup';
import runNow from '../../../../../openMarket/infrastructure/service/runNow';

const NOW = '2024-06-15T10:15:00.000Z';
const KNOWN = ['money_integer_cents'];

describe('RestoreBackup', () => {
  const target = sample('manual-1', BackupReason.MANUAL, '2024-06-15T10:00:00.000Z');
  const safety = sample('before-1', BackupReason.BEFORE_RESTORE, NOW);

  it('keeps a safety copy, stages the chosen backup, and asks for a restart', () => {
    const store = fakeStore({target, safety, databaseNames: KNOWN, listed: [target, safety]});
    const events = [];
    const useCase = use(store, events);

    const pending = runNow(useCase.restoreBackup({id: target.id}));

    expect(pending).to.be.instanceOf(PendingRestore);
    expect(pending.backupId).to.equal('manual-1');
    expect(pending.safetyBackupId).to.equal('before-1');
    expect(pending.stagedAt).to.equal(NOW);
    expect(store.reasons).to.deep.equal(['BEFORE_RESTORE']);
    expect(store.verified).to.deep.equal(['manual-1', 'before-1']);
    expect(store.staged).to.deep.equal([{id: 'manual-1', stagedAt: NOW}]);
    expect(store.removed).to.deep.equal([]);
    expect(events).to.have.length(1);
    expect(events[0]).to.be.instanceOf(BackupRestoreScheduled);
    expect(events[0].backupId).to.equal('manual-1');
    expect(events[0].safetyBackupId).to.equal('before-1');
    expect(events[0].stagedAt).to.equal(NOW);
    expect(events[0].constructor.type).to.equal('BackupRestoreScheduled');
  });

  it('does not delete the backup that is about to be restored', () => {
    const oldest = sample('d0', BackupReason.DAILY, '2024-06-15T10:00:00.000Z');
    const dailies = [oldest].concat([1, 2, 3, 4, 5, 6, 7].map(second => sample(
      `d${second}`,
      BackupReason.DAILY,
      `2024-06-15T10:00:0${second}.000Z`
    )));
    const store = fakeStore({
      target: oldest,
      safety,
      databaseNames: KNOWN,
      listed: dailies.concat([safety])
    });

    runNow(use(store, []).restoreBackup({id: oldest.id}));

    expect(store.removed).to.deep.equal([]);
    expect(store.staged.map(staged => staged.id)).to.deep.equal(['d0']);
  });

  it('refuses a backup whose file names a migration this version does not know', () => {
    const store = fakeStore({
      target,
      safety,
      databaseNames: ['money_integer_cents', 'future_v1'],
      listed: []
    });
    const events = [];

    expect(() => runNow(use(store, events).restoreBackup({id: target.id}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_SCHEMA_UNKNOWN);
    expect(store.reasons).to.deep.equal([]);
    expect(store.staged).to.deep.equal([]);
    expect(events).to.deep.equal([]);
  });

  it('refuses a backup whose manifest names a migration the file list omitted', () => {
    const newer = sample('manual-2', BackupReason.MANUAL, NOW, ['money_integer_cents', 'future_v1']);
    const store = fakeStore({
      target: newer,
      safety,
      databaseNames: ['money_integer_cents'],
      listed: []
    });

    expect(() => runNow(use(store, []).restoreBackup({id: newer.id}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_SCHEMA_UNKNOWN);
    expect(store.reasons).to.deep.equal([]);
  });

  it('does not start a second restore while one is waiting', () => {
    const store = fakeStore({target, safety, databaseNames: KNOWN, listed: [], pending: true});
    const events = [];

    expect(() => runNow(use(store, events).restoreBackup({id: target.id}))).to.throw()
      .with.property('code', ErrorCode.RESTORE_ALREADY_PENDING);
    expect(store.verified).to.deep.equal([]);
    expect(store.reasons).to.deep.equal([]);
    expect(events).to.deep.equal([]);
  });

  it('does not call the store for an id that leaves the backups folder', () => {
    const store = fakeStore({target, safety, databaseNames: KNOWN, listed: []});

    expect(() => runNow(use(store, []).restoreBackup({id: '../openmarket.sqlite'}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_INVALID);
    expect(store.pendingCalls).to.equal(0);
  });

  it('does not stage when the backup is missing', () => {
    const store = fakeStore({target, safety, databaseNames: KNOWN, listed: [], missing: true});

    expect(() => runNow(use(store, []).restoreBackup({id: target.id}))).to.throw(BackupNotFoundError);
    expect(store.reasons).to.deep.equal([]);
    expect(store.staged).to.deep.equal([]);
  });

  it('does not announce a restore when staging fails after the safety copy', () => {
    const store = fakeStore({
      target,
      safety,
      databaseNames: KNOWN,
      listed: [target, safety],
      stageError: new Error('disk full')
    });
    const events = [];

    expect(() => runNow(use(store, events).restoreBackup({id: target.id}))).to.throw('disk full');
    expect(store.reasons).to.deep.equal(['BEFORE_RESTORE']);
    expect(events).to.deep.equal([]);
  });
});

describe('BackupRestoreScheduled', () => {
  it('is a live event the registry can rebuild', () => {
    expect(eventClasses().BackupRestoreScheduled).to.equal(BackupRestoreScheduled);
    const restored = hydrate('BackupRestoreScheduled', {
      backupId: 'manual-1',
      safetyBackupId: 'before-1',
      stagedAt: NOW
    });
    expect(restored.backupId).to.equal('manual-1');
    expect(restored.safetyBackupId).to.equal('before-1');
    expect(restored.stagedAt).to.equal(NOW);
    expect(BackupRestoreScheduled.durable).to.equal(undefined);
  });
});

/**
 * @param {object} store
 * @param {BackupRestoreScheduled[]} events
 * @returns {RestoreBackup}
 */
function use(store, events) {
  return new RestoreBackup({
    shopBackupStore: store,
    clock: {now: () => NOW},
    domainEventBus: bus(events),
    knownSchemaMigrations: KNOWN
  });
}

/**
 * @param {string} id
 * @param {string} reason
 * @param {string} createdAt
 * @param {string[]} [schemaMigrations]
 * @returns {Backup}
 */
function sample(id, reason, createdAt, schemaMigrations = ['money_integer_cents']) {
  return new Backup({
    id,
    createdAt,
    reason,
    appVersion: '1.30.1',
    schemaVersion: schemaMigrations.length,
    schemaMigrations,
    size: 100
  });
}

/**
 * @param {object} params
 * @param {Backup} params.target
 * @param {Backup} params.safety
 * @param {string[]} params.databaseNames
 * @param {Backup[]} params.listed
 * @param {boolean} [params.pending]
 * @param {boolean} [params.missing]
 * @param {Error} [params.stageError]
 */
function fakeStore({target, safety, databaseNames, listed, pending = false, missing = false, stageError}) {
  const store = {
    pendingCalls: 0,
    verified: [],
    reasons: [],
    removed: [],
    staged: [],
    restorePending() {
      store.pendingCalls += 1;
      return Rx.Observable.of(pending);
    },
    verify({id}) {
      store.verified.push(id);
      if (missing && id === target.id) {
        return Rx.Observable.throw(new BackupNotFoundError({id}));
      }
      if (id === target.id) {
        return Rx.Observable.of(target);
      }
      if (id === safety.id) {
        return Rx.Observable.of(safety);
      }
      return Rx.Observable.throw(new BackupNotFoundError({id}));
    },
    schemaMigrations() {
      return Rx.Observable.of(databaseNames);
    },
    create({reason}) {
      store.reasons.push(reason);
      return Rx.Observable.of(safety);
    },
    list() {
      return Rx.Observable.of(listed);
    },
    remove({id}) {
      store.removed.push(id);
      return Rx.Observable.of(null);
    },
    stageRestore({id, stagedAt}) {
      store.staged.push({id, stagedAt});
      return stageError ? Rx.Observable.throw(stageError) : Rx.Observable.of(null);
    }
  };
  return store;
}

/**
 * @param {BackupRestoreScheduled[]} events
 */
function bus(events) {
  /** @type {BackupRestoreScheduled[]} */
  let queued = [];
  return {
    record(event) {
      queued.push(event);
    },
    raise() {
      queued.forEach(event => events.push(event));
      queued = [];
    },
    discard() {
      queued = [];
    }
  };
}
