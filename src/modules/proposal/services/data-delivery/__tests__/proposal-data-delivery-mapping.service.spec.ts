import { Types } from 'mongoose';
import { ProposalDataDeliveryMappingService } from '../proposal-data-delivery-mapping.service';
import { DeliveryInfo } from '../../../schema/sub-schema/data-delivery/delivery-info.schema';
import { SubDelivery } from '../../../schema/sub-schema/data-delivery/sub-delivery.schema';
import { DeliveryInfoUpdateDto } from '../../../dto/proposal/data-delivery/delivery-info.dto';
import { DeliveryInfoStatus } from '../../../enums/delivery-info-status.enum';
import { SubDeliveryStatus } from '../../../enums/data-delivery.enum';

describe('ProposalDataDeliveryMappingService', () => {
  let service: ProposalDataDeliveryMappingService;

  const deliveryId = new Types.ObjectId();
  const subDeliveryId = new Types.ObjectId();

  const storedResultUrl = 'https://dsf.example.org/results/1';
  const storedForwardedOnDate = new Date('2026-02-01T10:00:00.000Z');
  const storedFetchedResultsOn = new Date('2026-03-01T10:00:00.000Z');
  const storedLastSynced = new Date('2026-03-02T10:00:00.000Z');
  const storedCreatedAt = new Date('2026-01-15T10:00:00.000Z');
  const storedSubDeliveryCreatedAt = new Date('2026-01-16T10:00:00.000Z');

  // Stored _id values are ObjectIds, although the schema class types them as string.
  const buildStoredDeliveryInfo = (overrides: Partial<DeliveryInfo> = {}): DeliveryInfo =>
    ({
      _id: deliveryId,
      name: 'Stored name',
      deliveryDate: new Date('2026-04-01T00:00:00.000Z'),
      status: DeliveryInfoStatus.RESULTS_AVAILABLE,
      dms: 'DMS-STORED',
      manualEntry: false,
      resultUrl: storedResultUrl,
      fhirTaskId: 'fhir-task-1',
      fhirBusinessKey: 'business-key-1',
      forwardedOnDate: storedForwardedOnDate,
      fetchedResultsOn: storedFetchedResultsOn,
      lastSynced: storedLastSynced,
      createdAt: storedCreatedAt,
      updatedAt: new Date('2026-03-02T10:00:00.000Z'),
      subDeliveries: [
        {
          _id: subDeliveryId,
          location: 'LOC-STORED',
          status: SubDeliveryStatus.PENDING,
          createdAt: storedSubDeliveryCreatedAt,
          updatedAt: new Date('2026-01-16T10:00:00.000Z'),
        },
      ],
      ...overrides,
    }) as unknown as DeliveryInfo;

  // The request sends ids as strings and may carry any field of the GET response.
  const buildRequestDeliveryInfo = (overrides: Record<string, unknown> = {}): DeliveryInfoUpdateDto =>
    ({
      _id: deliveryId.toString(),
      name: 'Requested name',
      deliveryDate: new Date('2026-05-01T00:00:00.000Z'),
      status: DeliveryInfoStatus.FETCHED_BY_RESEARCHER,
      dms: 'DMS-REQUESTED',
      manualEntry: true,
      resultUrl: 'https://changed.example.org/results',
      forwardedOnDate: new Date('2030-01-01T00:00:00.000Z'),
      fetchedResultsOn: new Date('2030-01-01T00:00:00.000Z'),
      lastSynced: new Date('2030-01-01T00:00:00.000Z'),
      createdAt: new Date('2030-01-01T00:00:00.000Z'),
      subDeliveries: [
        {
          _id: subDeliveryId.toString(),
          location: 'LOC-REQUESTED',
          status: SubDeliveryStatus.ACCEPTED,
          createdAt: '2030-01-01T00:00:00.000Z',
        },
      ],
      ...overrides,
    }) as unknown as DeliveryInfoUpdateDto;

  beforeEach(() => {
    service = new ProposalDataDeliveryMappingService();
  });

  describe('mapToDeliveryInfoModel', () => {
    it('should return null for null and undefined', () => {
      expect(service.mapToDeliveryInfoModel(null)).toBeNull();
      expect(service.mapToDeliveryInfoModel(undefined)).toBeNull();
    });

    it('should copy only the editable fields and the sub-deliveries', () => {
      const [result] = service.mapToDeliveryInfoModel([buildRequestDeliveryInfo()]);

      expect(Object.keys(result).sort()).toEqual(
        ['_id', 'deliveryDate', 'dms', 'manualEntry', 'name', 'status', 'subDeliveries'].sort(),
      );
      expect(result).toEqual({
        _id: deliveryId.toString(),
        name: 'Requested name',
        deliveryDate: new Date('2026-05-01T00:00:00.000Z'),
        status: DeliveryInfoStatus.FETCHED_BY_RESEARCHER,
        dms: 'DMS-REQUESTED',
        manualEntry: true,
        subDeliveries: [
          {
            _id: subDeliveryId.toString(),
            location: 'LOC-REQUESTED',
            status: SubDeliveryStatus.ACCEPTED,
            createdAt: '2030-01-01T00:00:00.000Z',
          },
        ],
      });
      expect(result.subDeliveries[0]).toBeInstanceOf(SubDelivery);
    });

    it('should map missing sub-deliveries to an empty list', () => {
      const [result] = service.mapToDeliveryInfoModel([buildRequestDeliveryInfo({ subDeliveries: undefined })]);

      expect(result.subDeliveries).toEqual([]);
    });
  });

  describe('mergeDeliveryInfos', () => {
    it('should keep every server-owned field of a matched delivery, even when the request sends another value', () => {
      const [result] = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [buildRequestDeliveryInfo()]);

      expect(result.resultUrl).toBe(storedResultUrl);
      expect(result.fhirTaskId).toBe('fhir-task-1');
      expect(result.fhirBusinessKey).toBe('business-key-1');
      expect(result.forwardedOnDate).toBe(storedForwardedOnDate);
      expect(result.fetchedResultsOn).toBe(storedFetchedResultsOn);
      expect(result.lastSynced).toBe(storedLastSynced);
      expect(result.createdAt).toBe(storedCreatedAt);
    });

    it('should take the editable fields from the request', () => {
      const [result] = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [buildRequestDeliveryInfo()]);

      expect(result._id).toBe(deliveryId.toString());
      expect(result.name).toBe('Requested name');
      expect(result.deliveryDate).toEqual(new Date('2026-05-01T00:00:00.000Z'));
      expect(result.status).toBe(DeliveryInfoStatus.FETCHED_BY_RESEARCHER);
      expect(result.dms).toBe('DMS-REQUESTED');
      expect(result.manualEntry).toBe(true);
      expect(result.subDeliveries).toHaveLength(1);
      expect(result.subDeliveries[0].location).toBe('LOC-REQUESTED');
      expect(result.subDeliveries[0].status).toBe(SubDeliveryStatus.ACCEPTED);
    });

    it('should not take updatedAt from the stored delivery', () => {
      const [result] = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [buildRequestDeliveryInfo()]);

      expect(result.updatedAt).toBeUndefined();
    });

    it('should match a stored ObjectId with the same id sent as a string', () => {
      const stored = buildStoredDeliveryInfo();
      expect(stored._id).toBeInstanceOf(Types.ObjectId);

      const [result] = service.mergeDeliveryInfos([stored], [buildRequestDeliveryInfo({ _id: deliveryId.toString() })]);

      expect(result.fhirTaskId).toBe('fhir-task-1');
    });

    it('should keep the stored createdAt of a matched sub-delivery', () => {
      const [result] = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [buildRequestDeliveryInfo()]);

      expect(result.subDeliveries[0].createdAt).toBe(storedSubDeliveryCreatedAt);
    });

    it('should map a sub-delivery with an unknown or missing id as today', () => {
      const unknownSubDeliveryId = new Types.ObjectId().toString();
      const request = buildRequestDeliveryInfo({
        subDeliveries: [
          { _id: unknownSubDeliveryId, location: 'LOC-NEW', status: SubDeliveryStatus.PENDING },
          { location: 'LOC-WITHOUT-ID', status: SubDeliveryStatus.PENDING },
        ],
      });

      const [result] = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [request]);

      expect(result.subDeliveries).toEqual(service.mapToDeliveryInfoModel([request])[0].subDeliveries);
      expect(result.subDeliveries[0].createdAt).toBeUndefined();
      expect(result.subDeliveries[1].createdAt).toBeUndefined();
    });

    it('should map a delivery with an unknown id as today and keep the stored delivery after it', () => {
      const request = buildRequestDeliveryInfo({ _id: new Types.ObjectId().toString() });
      const stored = buildStoredDeliveryInfo();

      const result = service.mergeDeliveryInfos([stored], [request]);

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(service.mapToDeliveryInfoModel([request])[0]);
      expect(result[0].fhirTaskId).toBeUndefined();
      expect(result[0].resultUrl).toBeUndefined();
      expect(result[1]).toBe(stored);
    });

    it('should map a delivery without an id as today and keep the stored delivery after it', () => {
      const request = buildRequestDeliveryInfo({ _id: undefined });
      const stored = buildStoredDeliveryInfo();

      const result = service.mergeDeliveryInfos([stored], [request]);

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(service.mapToDeliveryInfoModel([request])[0]);
      expect(result[0].createdAt).toBeUndefined();
      expect(result[1]).toBe(stored);
    });

    it('should keep the order of the request and keep stored deliveries it leaves out, unchanged, after it', () => {
      const secondId = new Types.ObjectId();
      const leftOutId = new Types.ObjectId();
      const leftOut = buildStoredDeliveryInfo({
        _id: leftOutId as unknown as string,
        name: 'Left out',
        fhirTaskId: 'fhir-task-left-out',
      });
      const stored = [
        buildStoredDeliveryInfo(),
        leftOut,
        buildStoredDeliveryInfo({ _id: secondId as unknown as string, fhirTaskId: 'fhir-task-2' }),
      ];

      const result = service.mergeDeliveryInfos(stored, [
        buildRequestDeliveryInfo({ _id: secondId.toString(), name: 'Second' }),
        buildRequestDeliveryInfo({ name: 'First' }),
      ]);

      expect(result.map(({ name }) => name)).toEqual(['Second', 'First', 'Left out']);
      expect(result.map(({ fhirTaskId }) => fhirTaskId)).toEqual(['fhir-task-2', 'fhir-task-1', 'fhir-task-left-out']);
      expect(result[2]).toBe(leftOut);
    });

    it('should keep a delivery entered after the page was loaded (stale "Request new DMS")', () => {
      const enteredLaterId = new Types.ObjectId();
      const enteredLater = buildStoredDeliveryInfo({
        _id: enteredLaterId as unknown as string,
        name: 'Entered later',
        manualEntry: true,
      });

      const result = service.mergeDeliveryInfos(
        [buildStoredDeliveryInfo(), enteredLater],
        [buildRequestDeliveryInfo()],
      );

      expect(result).toHaveLength(2);
      expect(String(result[0]._id)).toBe(deliveryId.toString());
      expect(result[1]).toBe(enteredLater);
    });

    it('should not repeat a stored delivery that the request names', () => {
      const result = service.mergeDeliveryInfos([buildStoredDeliveryInfo()], [buildRequestDeliveryInfo()]);

      expect(result).toHaveLength(1);
    });

    it('should return the stored list when the request has no list', () => {
      const stored = [buildStoredDeliveryInfo()];

      expect(service.mergeDeliveryInfos(stored, null)).toBe(stored);
      expect(service.mergeDeliveryInfos(stored, undefined)).toBe(stored);
    });

    it('should return an empty list when neither the request nor the stored data has a list', () => {
      expect(service.mergeDeliveryInfos(null, null)).toEqual([]);
      expect(service.mergeDeliveryInfos(undefined, undefined)).toEqual([]);
    });

    it('should map the request as today when nothing is stored', () => {
      const request = [buildRequestDeliveryInfo()];

      expect(service.mergeDeliveryInfos(undefined, request)).toEqual(service.mapToDeliveryInfoModel(request));
      expect(service.mergeDeliveryInfos([], request)).toEqual(service.mapToDeliveryInfoModel(request));
    });

    it('should not copy a stored field that is undefined over a request value', () => {
      const stored = buildStoredDeliveryInfo({
        resultUrl: undefined,
        lastSynced: undefined,
        subDeliveries: [
          {
            _id: subDeliveryId as unknown as string,
            location: 'LOC-STORED',
            status: SubDeliveryStatus.PENDING,
            createdAt: undefined,
            updatedAt: undefined,
          },
        ],
      });

      const [result] = service.mergeDeliveryInfos([stored], [buildRequestDeliveryInfo()]);

      expect(Object.prototype.hasOwnProperty.call(result, 'resultUrl')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(result, 'lastSynced')).toBe(false);
      expect(result.fhirTaskId).toBe('fhir-task-1');
      // mapToSubDeliveryModel takes createdAt from the request; an undefined stored value must not erase it.
      expect(result.subDeliveries[0].createdAt).toBe('2030-01-01T00:00:00.000Z');
    });

    it('should keep the request sub-deliveries when the stored delivery has none', () => {
      const [result] = service.mergeDeliveryInfos(
        [buildStoredDeliveryInfo({ subDeliveries: undefined })],
        [buildRequestDeliveryInfo()],
      );

      expect(result.subDeliveries).toHaveLength(1);
      expect(result.subDeliveries[0].location).toBe('LOC-REQUESTED');
      expect(result.fhirTaskId).toBe('fhir-task-1');
    });
  });
});
