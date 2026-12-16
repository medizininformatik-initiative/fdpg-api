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
  describe('a location changed its project components', () => {
    const locationEvents = [
      { type: HistoryEventType.LocationProjectComponentsChange, location: 'UKL', owner: {}, data: {} },
      { type: HistoryEventType.LocationProjectComponentsChange, location: 'UKT', owner: {}, data: {} },
    ];
    const visibleLocations = (role: Role, miiLocation?: string) => {
      const user = { userId: 'id', singleKnownRole: role, miiLocation } as IRequestUser;
      const output = plainToClass(Container, { history: locationEvents }, { groups: convertUserToGroups(user) });
      return output.history.map((event) => (event as unknown as { location: string }).location);
    };

    it.each([Role.FdpgMember, Role.DataSourceMember])('shows the events of every location to %s', (role) => {
      expect(visibleLocations(role)).toEqual(['UKL', 'UKT']);
    });

    it.each([Role.DizMember, Role.UacMember])('shows %s only the event of its own location', (role) => {
      expect(visibleLocations(role, 'UKL')).toEqual(['UKL']);
      expect(visibleLocations(role, 'UKHD')).toEqual([]);
    });

    it.each(
      Object.values(Role).filter(
        (role) => ![Role.FdpgMember, Role.DataSourceMember, Role.DizMember, Role.UacMember].includes(role),
      ),
    )('hides the events from %s, also with a location', (role) => {
      expect(visibleLocations(role, 'UKL')).toEqual([]);
    });
  });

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
