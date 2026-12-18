import {expect} from 'chai';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import ListBackups from '../../../../../openMarket/application/service/backup/ListBackups';
import runNow from '../../../../../openMarket/infrastructure/service/runNow';

describe('ListBackups', () => {
  it('returns the store list unchanged', () => {
    const listed = [{id: 'one'}];
    const useCase = new ListBackups({
      shopBackupStore: {list: () => Rx.Observable.of(listed)}
    });

    expect(runNow(useCase.listBackups())).to.equal(listed);
  });
});
