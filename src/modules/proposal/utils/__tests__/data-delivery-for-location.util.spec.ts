import { DataDeliveryGetDto } from '../../dto/proposal/data-delivery/data-delivery.dto';
import { DeliveryInfoGetDto } from '../../dto/proposal/data-delivery/delivery-info.dto';
import { DeliveryAcceptance, SubDeliveryStatus } from '../../enums/data-delivery.enum';
import { DeliveryInfoStatus } from '../../enums/delivery-info-status.enum';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { getDataDeliveryForLocation, LOCATION_DATA_DELIVERY_STATUSES } from '../data-delivery-for-location.util';

const LOCATION = 'UKT';
const STATUS = ProposalStatus.ExpectDataDelivery;

const DELIVERY_INFO_KEYS = [
  '_id',
  'name',
  'deliveryDate',
  'status',
  'dms',
  'manualEntry',
  'lastSynced',
  'createdAt',
  'updatedAt',
  'forwardedOnDate',
  'fetchedResultsOn',
  'subDeliveries',
  'deliveredLocationCount',
  'locationCount',
].sort();

const SUB_DELIVERY_KEYS = ['_id', 'location', 'status', 'createdAt', 'updatedAt'].sort();

let rowId = 0;
const row = (location: string, status: SubDeliveryStatus) => ({
  _id: `row-${++rowId}`,
  location,
  status,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  updatedAt: new Date('2026-10-02T00:00:00.000Z'),
  isDone: true,
  extra: 'must not be copied',
});

const deliveryInfo = (name: string, subDeliveries: any[] | undefined, overrides: Record<string, unknown> = {}) =>
  ({
    _id: `delivery-${name}`,
    name,
    deliveryDate: new Date('2026-10-03T00:00:00.000Z'),
    status: DeliveryInfoStatus.PENDING,
    subDeliveries,
    lastSynced: new Date('2026-10-04T00:00:00.000Z'),
    createdAt: new Date('2026-10-05T00:00:00.000Z'),
    updatedAt: new Date('2026-10-06T00:00:00.000Z'),
    dms: 'UKHD',
    manualEntry: false,
    forwardedOnDate: new Date('2026-10-07T00:00:00.000Z'),
    fetchedResultsOn: new Date('2026-10-08T00:00:00.000Z'),
    ...overrides,
  }) as unknown as DeliveryInfoGetDto;

const dataDelivery = (deliveryInfos: DeliveryInfoGetDto[] | null | undefined) =>
  ({
    _id: 'data-delivery-id',
    isDone: true,
    dataManagementSite: 'UKHD',
    acceptance: DeliveryAcceptance.ACCEPTED,
    deliveryInfos,
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    updatedAt: new Date('2026-09-02T00:00:00.000Z'),
  }) as unknown as DataDeliveryGetDto;

describe('getDataDeliveryForLocation', () => {
  describe('when nothing is returned', () => {
    it.each([null, undefined])('returns undefined for a data delivery of %s', (value) => {
      expect(getDataDeliveryForLocation(value, STATUS, LOCATION)).toBeUndefined();
    });

    it.each(['', undefined])('returns undefined for the location %p', (location) => {
      expect(getDataDeliveryForLocation(dataDelivery([]), STATUS, location)).toBeUndefined();
    });

    it('returns undefined without a proposal status', () => {
      expect(getDataDeliveryForLocation(dataDelivery([]), undefined, LOCATION)).toBeUndefined();
    });

    it.each(Object.values(ProposalStatus).filter((status) => !LOCATION_DATA_DELIVERY_STATUSES.includes(status)))(
      'returns undefined in %s',
      (status) => {
        expect(getDataDeliveryForLocation(dataDelivery([]), status, LOCATION)).toBeUndefined();
      },
    );
  });

  it.each(LOCATION_DATA_DELIVERY_STATUSES)('returns a result in %s', (status) => {
    expect(getDataDeliveryForLocation(dataDelivery([]), status, LOCATION)).toBeDefined();
  });

  it('copies only the top-level fields of the data delivery', () => {
    const result = getDataDeliveryForLocation(dataDelivery([]), STATUS, LOCATION);

    expect(result).toEqual({
      dataManagementSite: 'UKHD',
      acceptance: DeliveryAcceptance.ACCEPTED,
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
      updatedAt: new Date('2026-09-02T00:00:00.000Z'),
      deliveryInfos: [],
    });
  });

  it.each([null, undefined])('treats delivery infos of %s as an empty list', (deliveryInfos) => {
    expect(getDataDeliveryForLocation(dataDelivery(deliveryInfos), STATUS, LOCATION).deliveryInfos).toEqual([]);
  });

  it('keeps only the deliveries with a row for the location, in their order', () => {
    const input = dataDelivery([
      deliveryInfo('A', [row('UKT', SubDeliveryStatus.PENDING), row('UKA', SubDeliveryStatus.PENDING)]),
      deliveryInfo('B', [row('UKA', SubDeliveryStatus.PENDING)]),
      deliveryInfo('C', [row('UKHD', SubDeliveryStatus.PENDING), row('UKT', SubDeliveryStatus.PENDING)]),
    ]);

    const result = getDataDeliveryForLocation(input, STATUS, LOCATION);

    expect(result.deliveryInfos.map((info) => info.name)).toEqual(['A', 'C']);
  });

  it.each([[[]], [undefined]])('drops a delivery whose rows are %p', (subDeliveries) => {
    const input = dataDelivery([deliveryInfo('A', subDeliveries)]);

    expect(getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos).toEqual([]);
  });

  it('keeps only the own row, with the allowed fields only', () => {
    const own = row('UKT', SubDeliveryStatus.DELIVERED);
    const input = dataDelivery([deliveryInfo('A', [row('UKA', SubDeliveryStatus.DELIVERED), own])]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect(result.subDeliveries).toEqual([
      {
        _id: own._id,
        location: 'UKT',
        status: SubDeliveryStatus.DELIVERED,
        createdAt: own.createdAt,
        updatedAt: own.updatedAt,
      },
    ]);
    expect(Object.keys(result.subDeliveries[0]).sort()).toEqual(SUB_DELIVERY_KEYS);
  });

  it('copies only the allowed delivery fields, even when the input carries hidden ones', () => {
    const input = dataDelivery([
      deliveryInfo('A', [row('UKT', SubDeliveryStatus.DELIVERED)], {
        status: DeliveryInfoStatus.RESULTS_AVAILABLE,
        resultUrl: 'https://dms.example.org/results',
        fhirTaskId: 'task-id',
        fhirBusinessKey: 'business-key',
        isDone: true,
      }),
    ]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect(Object.keys(result).sort()).toEqual(DELIVERY_INFO_KEYS);
    expect(result).toEqual({
      _id: 'delivery-A',
      name: 'A',
      deliveryDate: new Date('2026-10-03T00:00:00.000Z'),
      status: DeliveryInfoStatus.RESULTS_AVAILABLE,
      dms: 'UKHD',
      manualEntry: false,
      lastSynced: new Date('2026-10-04T00:00:00.000Z'),
      createdAt: new Date('2026-10-05T00:00:00.000Z'),
      updatedAt: new Date('2026-10-06T00:00:00.000Z'),
      forwardedOnDate: new Date('2026-10-07T00:00:00.000Z'),
      fetchedResultsOn: new Date('2026-10-08T00:00:00.000Z'),
      subDeliveries: [expect.objectContaining({ location: 'UKT' })],
      deliveredLocationCount: 1,
      locationCount: 1,
    });
    expect(JSON.stringify(result)).not.toMatch(/resultUrl|fhirTaskId|fhirBusinessKey|must not be copied/);
  });

  it('counts delivered and accepted rows out of the rows that are not canceled', () => {
    const input = dataDelivery([
      deliveryInfo('A', [
        row('UKT', SubDeliveryStatus.PENDING),
        row('UKA', SubDeliveryStatus.DELIVERED),
        row('UKHD', SubDeliveryStatus.ACCEPTED),
        row('UKF', SubDeliveryStatus.REPEATED),
        row('UKL', SubDeliveryStatus.CANCELED),
        row('UKE', SubDeliveryStatus.DELIVERED),
      ]),
    ]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect(result.locationCount).toBe(5);
    expect(result.deliveredLocationCount).toBe(3);
  });

  it('counts the other locations rows before they are removed', () => {
    const input = dataDelivery([
      deliveryInfo('A', [
        row('UKT', SubDeliveryStatus.PENDING),
        row('UKA', SubDeliveryStatus.DELIVERED),
        row('UKHD', SubDeliveryStatus.DELIVERED),
      ]),
    ]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect(result.subDeliveries).toHaveLength(1);
    expect([result.deliveredLocationCount, result.locationCount]).toEqual([2, 3]);
  });

  it('keeps a canceled own row without counting it', () => {
    const input = dataDelivery([
      deliveryInfo('A', [row('UKT', SubDeliveryStatus.CANCELED), row('UKA', SubDeliveryStatus.ACCEPTED)]),
    ]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect(result.subDeliveries.map((subDelivery) => subDelivery.status)).toEqual([SubDeliveryStatus.CANCELED]);
    expect([result.deliveredLocationCount, result.locationCount]).toEqual([1, 1]);
  });

  it('gives 0 of 0 for a delivery whose rows are all canceled', () => {
    const input = dataDelivery([
      deliveryInfo('A', [row('UKT', SubDeliveryStatus.CANCELED), row('UKA', SubDeliveryStatus.CANCELED)]),
    ]);

    const [result] = getDataDeliveryForLocation(input, STATUS, LOCATION).deliveryInfos;

    expect([result.deliveredLocationCount, result.locationCount]).toEqual([0, 0]);
  });

  it('does not change the input', () => {
    const input = dataDelivery([
      deliveryInfo('A', [row('UKT', SubDeliveryStatus.DELIVERED), row('UKA', SubDeliveryStatus.PENDING)], {
        resultUrl: 'https://dms.example.org/results',
      }),
      deliveryInfo('B', [row('UKA', SubDeliveryStatus.PENDING)]),
    ]);
    const before = structuredClone(input);

    getDataDeliveryForLocation(input, STATUS, LOCATION);

    expect(input).toEqual(before);
  });
});
