import {expect} from 'chai';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import Backup from '../../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../../openMarket/domain/backup/BackupReason';
import BackupVerificationFailedError from '../../../../../openMarket/domain/backup/BackupVerificationFailedError';
import BackupCreated from '../../../../../openMarket/domain/event/BackupCreated';
import {eventClasses, hydrate} from '../../../../../openMarket/domain/event/registry';
import ErrorCode from '../../../../../openMarket/domain/error/ErrorCode';
import CreateBackup from '../../../../../openMarket/application/service/backup/CreateBackup';
import runNow from '../../../../../openMarket/infrastructure/service/runNow';

const NOW = '2024-06-15T10:15:00.000Z';

describe('CreateBackup', () => {
  it('creates, verifies, prunes, and raises one live event', () => {
    const created = sample('fresh', NOW, BackupReason.MANUAL);
    const expired = sample('old-before', '2000-01-01T00:00:00.000Z', BackupReason.BEFORE_MIGRATION);
    const kept = sample('manual-old', '2001-01-01T00:00:00.000Z', BackupReason.MANUAL);
    const store = fakeStore({created, listed: [expired, created, kept]});
    const events = [];
    const useCase = new CreateBackup({
      shopBackupStore: store,
      clock: {now: () => NOW},
      domainEventBus: bus(events)
    });

    const result = runNow(useCase.createBackup({reason: BackupReason.MANUAL}));

    expect(result).to.equal(created);
    expect(store.reasons).to.deep.equal(['MANUAL']);
    expect(store.verified).to.deep.equal(['fresh']);
    expect(store.removed).to.deep.equal(['old-before']);
    expect(events).to.have.length(1);
    expect(events[0]).to.be.instanceOf(BackupCreated);
    expect(events[0].id).to.equal('fresh');
    expect(events[0].reason).to.equal('MANUAL');
    expect(events[0].createdAt).to.equal(NOW);
    expect(events[0].size).to.equal(100);
    expect(events[0].constructor.type).to.equal('BackupCreated');
  });

  it('drops the eighth routine backup and keeps the one just written', () => {
    const created = sample('d7', '2024-06-15T10:00:07.000Z', BackupReason.DAILY);
    const listed = [0, 1, 2, 3, 4, 5, 6, 7].map(second => sample(
      `d${second}`,
      `2024-06-15T10:00:0${second}.000Z`,
      BackupReason.DAILY
    ));
    const store = fakeStore({created, listed});
    const events = [];
    const useCase = new CreateBackup({
      shopBackupStore: store,
      clock: {now: () => NOW},
      domainEventBus: bus(events)
    });

    runNow(useCase.createBackup({reason: BackupReason.DAILY}));

    expect(store.removed).to.deep.equal(['d0']);
    expect(events.map(event => event.id)).to.deep.equal(['d7']);
  });

  it('does not call the store for an unknown reason', () => {
    const store = fakeStore({created: sample('fresh', NOW, BackupReason.MANUAL), listed: []});
    const events = [];
    const useCase = new CreateBackup({
      shopBackupStore: store,
      clock: {now: () => NOW},
      domainEventBus: bus(events)
    });

    expect(() => runNow(useCase.createBackup({reason: 'WEEKLY'}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_REASON_INVALID);
    expect(store.reasons).to.deep.equal([]);
    expect(events).to.deep.equal([]);
  });

  it('removes a copy that fails the integrity check and does not prune or raise', () => {
    const created = sample('fresh', NOW, BackupReason.MANUAL);
    const failure = new BackupVerificationFailedError({id: 'fresh', detail: 'row missing'});
    const store = fakeStore({created, listed: [created], verifyError: failure});
    const events = [];
    const useCase = new CreateBackup({
      shopBackupStore: store,
      clock: {now: () => NOW},
      domainEventBus: bus(events)
    });

    expect(() => runNow(useCase.createBackup({reason: BackupReason.MANUAL}))).to.throw(BackupVerificationFailedError);
    expect(store.removed).to.deep.equal(['fresh']);
    expect(store.listed).to.equal(false);
    expect(events).to.deep.equal([]);
  });

  it('leaves the copy in place when verify fails for another reason', () => {
    const created = sample('fresh', NOW, BackupReason.MANUAL);
    const store = fakeStore({
      created,
      listed: [],
      verifyError: Object.assign(new Error('disk'), {code: ErrorCode.BACKUP_NOT_FOUND})
    });
    const useCase = new CreateBackup({
      shopBackupStore: store,
      clock: {now: () => NOW},
      domainEventBus: bus([])
    });

    expect(() => runNow(useCase.createBackup({reason: BackupReason.MANUAL}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_NOT_FOUND);
    expect(store.removed).to.deep.equal([]);
  });
});

describe('BackupCreated', () => {
  it('is a live event the registry can rebuild', () => {
    expect(eventClasses().BackupCreated).to.equal(BackupCreated);
    const restored = hydrate('BackupCreated', {
      id: 'manual-1',
      reason: 'MANUAL',
      createdAt: NOW,
      size: 12
    });
    expect(restored.id).to.equal('manual-1');
    expect(restored.reason).to.equal('MANUAL');
    expect(restored.createdAt).to.equal(NOW);
    expect(restored.size).to.equal(12);
    expect(BackupCreated.durable).to.equal(undefined);
  });
});

/**
 * @param {string} id
 * @param {string} createdAt
 * @param {string} reason
 * @returns {Backup}
 */
function sample(id, createdAt, reason) {
  return new Backup({
    id,
    createdAt,
    reason,
    appVersion: '1.30.1',
    schemaVersion: 2,
    schemaMigrations: ['money_integer_cents', 'vat_rates_v1'],
    size: 100
  });
}

/**
 * @param {object} params
 * @param {Backup} params.created
 * @param {Backup[]} params.listed
 * @param {Error} [params.verifyError]
 */
function fakeStore({created, listed, verifyError}) {
  const store = {
    reasons: [],
    verified: [],
    removed: [],
    listed: false,
    create({reason}) {
      store.reasons.push(reason);
      return Rx.Observable.of(created);
    },
    verify({id}) {
      store.verified.push(id);
      return verifyError ? Rx.Observable.throw(verifyError) : Rx.Observable.of(created);
    },
    list() {
      store.listed = true;
      return Rx.Observable.of(listed);
    },
    remove({id}) {
      store.removed.push(id);
      return Rx.Observable.of(null);
    }
  };
  return store;
}

/**
 * @param {BackupCreated[]} events
 */
function bus(events) {
  let queued = null;
  return {
    record(event) {
      queued = event;
    },
    raise() {
      if (queued) {
        events.push(queued);
      }
      queued = null;
    },
    discard() {
      queued = null;
    }
  };
}
