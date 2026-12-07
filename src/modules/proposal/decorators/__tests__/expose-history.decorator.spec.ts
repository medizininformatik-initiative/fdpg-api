import 'reflect-metadata';
import { plainToClass } from 'class-transformer';
import { Role } from 'src/shared/enums/role.enum';
import { convertUserToGroups } from 'src/shared/utils/user-group.utils';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { HistoryEventType } from '../../enums/history-event.enum';
import { ExposeHistory } from '../expose-history.decorator';

class Container {
  @ExposeHistory()
  history: { type: HistoryEventType }[];
}

const events = [
  { type: HistoryEventType.ProposalLocationCheck, owner: {}, data: {} },
  { type: HistoryEventType.ProjectComponentsChange, owner: {}, data: {} },
];

const visibleTypes = (role: Role) => {
  const user = { userId: 'id', singleKnownRole: role, miiLocation: 'UKL' } as IRequestUser;
  const output = plainToClass(Container, { history: events }, { groups: convertUserToGroups(user) });
  return output.history.map((event) => event.type);
};

describe('ExposeHistory', () => {
  it.each([Role.FdpgMember, Role.DataSourceMember])('shows the project components change to %s', (role) => {
    expect(visibleTypes(role)).toEqual([
      HistoryEventType.ProposalLocationCheck,
      HistoryEventType.ProjectComponentsChange,
    ]);
  });

  it.each(Object.values(Role).filter((role) => ![Role.FdpgMember, Role.DataSourceMember].includes(role)))(
    'hides the project components change from %s and still shows other events',
    (role) => {
      expect(visibleTypes(role)).toEqual([HistoryEventType.ProposalLocationCheck]);
    },
  );
});
