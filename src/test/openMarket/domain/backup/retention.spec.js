import {expect} from 'chai';
import Backup from '../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../openMarket/domain/backup/BackupReason';
import retention from '../../../../openMarket/domain/backup/retention';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

const NOW = '2024-06-16T12:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('retention', () => {
  it('deletes nothing from an empty list and does not require a backup class', () => {
    expect(retention([], NOW)).to.deep.equal([]);
  });

  it('rejects a clock instant that is not a timestamp', () => {
    expect(() => retention([], 'yesterday')).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });

  const exact = new Date(Date.parse(NOW) - 180 * DAY_MS).toISOString();
  const justOlder = new Date(Date.parse(NOW) - 180 * DAY_MS - 1).toISOString();

  const cases = [
    {
      name: 'keeps fewer than seven routine backups however old they are',
      backups: [
        ['old-1', '2020-01-01T00:00:00.000Z', BackupReason.DAILY],
        ['old-2', '2020-01-02T00:00:00.000Z', BackupReason.STARTUP],
        ['old-3', '2020-01-03T00:00:00.000Z', BackupReason.DAILY]
      ],
      deleted: []
    },
    {
      name: 'keeps exactly seven routine backups in one week',
      backups: seconds(0, 7).map(second => [`d${second}`, june15(second), BackupReason.DAILY]),
      deleted: []
    },
    {
      name: 'drops the oldest of eight routine backups that share a week',
      backups: seconds(0, 8).map(second => [`d${second}`, june15(second), BackupReason.DAILY]),
      deleted: ['d0']
    },
    {
      name: 'counts STARTUP toward the same seven as DAILY',
      backups: [
        ['startup-old', june15(0), BackupReason.STARTUP],
        ...seconds(1, 7).map(second => [`d${second}`, june15(second), BackupReason.DAILY])
      ],
      deleted: ['startup-old']
    },
    {
      name: 'drops only the oldest when eight STARTUP backups share a week',
      backups: seconds(0, 8).map(second => [`s${second}`, june15(second), BackupReason.STARTUP]),
      deleted: ['s0']
    },
    {
      name: 'keeps the newest routine backup in each of the last eight ISO weeks',
      backups: [
        ['edge-old', '2024-04-22T00:00:00.000Z', BackupReason.DAILY],
        ['edge-new', '2024-04-22T18:00:00.000Z', BackupReason.STARTUP],
        ['outside', '2024-04-21T12:00:00.000Z', BackupReason.DAILY],
        ...seconds(1, 7).map(second => [`r${second}`, june15(second), BackupReason.DAILY])
      ],
      deleted: ['edge-old', 'outside']
    },
    {
      name: 'does not keep a routine backup from a week after now',
      backups: [
        ['current-week', '2024-06-15T12:00:00.000Z', BackupReason.DAILY],
        ['future-mid', '2024-06-17T12:00:00.000Z', BackupReason.DAILY],
        ...seconds(1, 7).map(second => [`f${second}`, june24(second), BackupReason.DAILY])
      ],
      deleted: ['future-mid']
    },
    {
      name: 'keeps every manual backup and still prunes the routine quota',
      backups: [
        ['manual-old', '2000-01-01T00:00:00.000Z', BackupReason.MANUAL],
        ...seconds(0, 8).map(second => [`d${second}`, june15(second), BackupReason.DAILY])
      ],
      deleted: ['d0']
    },
    {
      name: 'keeps each BEFORE reason for 180 days including the exact boundary',
      backups: [
        ['migration-exact', exact, BackupReason.BEFORE_MIGRATION],
        ['import-exact', exact, BackupReason.BEFORE_IMPORT],
        ['restore-old', justOlder, BackupReason.BEFORE_RESTORE],
        ['migration-later', '2024-06-17T00:00:00.000Z', BackupReason.BEFORE_MIGRATION]
      ],
      deleted: ['restore-old']
    },
    {
      name: 'deletes an unknown reason',
      plain: [{id: 'weird', createdAt: NOW, reason: 'WEEKLY'}],
      deleted: ['weird']
    },
    {
      name: 'lists deletions in input order',
      backups: [
        ['old-before', '2000-01-01T00:00:00.000Z', BackupReason.BEFORE_MIGRATION],
        ...seconds(0, 8).map(second => [`d${second}`, june15(second), BackupReason.DAILY])
      ],
      deleted: ['old-before', 'd0']
    },
    {
      name: 'keeps the first of two routine backups that share a timestamp when the week needs one',
      backups: seconds(0, 8).map(second => [`a${second + 1}`, '2024-06-15T10:00:00.000Z', BackupReason.DAILY]),
      deleted: ['a8']
    }
  ];

  cases.forEach(spec => {
    it(spec.name, () => {
      const input = spec.plain || spec.backups.map(([id, createdAt, reason]) => backup(id, createdAt, reason));
      const before = input.map(item => item.id);
      const deleted = retention(input, NOW).map(item => item.id);

      expect(deleted).to.deep.equal(spec.deleted);
      expect(input.map(item => item.id)).to.deep.equal(before);
    });
  });
});

/**
 * @param {number} from
 * @param {number} count
 * @returns {number[]}
 */
function seconds(from, count) {
  const values = [];
  for (let second = from; second < from + count; second += 1) {
    values.push(second);
  }
  return values;
}

/**
 * @param {number} second
 * @returns {string}
 */
function june15(second) {
  return `2024-06-15T10:00:${String(second).padStart(2, '0')}.000Z`;
}

/**
 * @param {number} second
 * @returns {string}
 */
function june24(second) {
  return `2024-06-24T12:00:${String(second).padStart(2, '0')}.000Z`;
}

/**
 * @param {string} id
 * @param {string} createdAt
 * @param {string} reason
 * @returns {Backup}
 */
function backup(id, createdAt, reason) {
  return new Backup({
    id,
    createdAt,
    reason,
    appVersion: '1.30.1',
    schemaVersion: 1,
    schemaMigrations: ['recorded'],
    size: 1
  });
}
