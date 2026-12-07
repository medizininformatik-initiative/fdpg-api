import { Injectable } from '@nestjs/common';
import { DeliveryInfoUpdateDto } from '../../dto/proposal/data-delivery/delivery-info.dto';
import { DeliveryInfo } from '../../schema/sub-schema/data-delivery/delivery-info.schema';
import { SubDelivery } from '../../schema/sub-schema/data-delivery/sub-delivery.schema';
import { SubDeliveryUpdateDto } from '../../dto/proposal/data-delivery/sub-delivery.dto';

// Fields of a delivery that only the server sets. A client never sends them reliably
// (fhirTaskId and fhirBusinessKey are not even exposed to it), so they are kept from
// the stored entry when the delivery list is rebuilt.
const SERVER_OWNED_DELIVERY_INFO_FIELDS = [
  'resultUrl',
  'fhirTaskId',
  'fhirBusinessKey',
  'forwardedOnDate',
  'fetchedResultsOn',
  'lastSynced',
  'createdAt',
] as const satisfies readonly (keyof DeliveryInfo)[];

@Injectable()
export class ProposalDataDeliveryMappingService {
  constructor() {}

  mapToDeliveryInfoModel = (dtos: DeliveryInfoUpdateDto[] | null | undefined): DeliveryInfo[] | null => {
    if (dtos === undefined || dtos === null) return null;

    return dtos.map((dto) => ({
      _id: dto._id,
      name: dto.name,
      deliveryDate: dto.deliveryDate,
      status: dto.status,
      dms: dto.dms,
      manualEntry: dto.manualEntry,
      subDeliveries: (dto.subDeliveries || []).map(this.mapToSubDeliveryModel),
    }));
  };

  // The request sets the editable fields of the deliveries it names. For a delivery that is already
  // stored, the server-owned fields and the sub-deliveries' createdAt come from the stored entry.
  // Stored deliveries that the request leaves out are kept unchanged after the request's entries:
  // no screen removes a delivery, and a request built from a page loaded earlier must not delete a
  // delivery that was entered since. Stored ids are ObjectIds and request ids are strings, so ids are
  // compared as strings.
  mergeDeliveryInfos = (
    stored: DeliveryInfo[] | null | undefined,
    dtos: DeliveryInfoUpdateDto[] | null | undefined,
  ): DeliveryInfo[] => {
    if (dtos === undefined || dtos === null) return stored ?? [];

    const storedById = this.mapById(stored);
    const requestedIds = new Set<string>();

    const merged = this.mapToDeliveryInfoModel(dtos).map((deliveryInfo) => {
      const storedDeliveryInfo = this.findStored(storedById, deliveryInfo._id);
      if (!storedDeliveryInfo) return deliveryInfo;

      requestedIds.add(String(deliveryInfo._id));
      SERVER_OWNED_DELIVERY_INFO_FIELDS.forEach((field) =>
        this.keepStoredValue(deliveryInfo, storedDeliveryInfo, field),
      );
      this.mergeSubDeliveries(storedDeliveryInfo.subDeliveries, deliveryInfo.subDeliveries);

      return deliveryInfo;
    });

    const leftOut = (stored ?? []).filter(
      (storedDeliveryInfo) =>
        !!storedDeliveryInfo && !(storedDeliveryInfo._id && requestedIds.has(String(storedDeliveryInfo._id))),
    );

    return [...merged, ...leftOut];
  };

  private mergeSubDeliveries = (stored: SubDelivery[] | null | undefined, subDeliveries: SubDelivery[]): void => {
    const storedById = this.mapById(stored);

    subDeliveries.forEach((subDelivery) => {
      const storedSubDelivery = this.findStored(storedById, subDelivery._id);
      if (storedSubDelivery) {
        this.keepStoredValue(subDelivery, storedSubDelivery, 'createdAt');
      }
    });
  };

  private mapById = <T extends { _id?: unknown }>(entries: T[] | null | undefined): Map<string, T> =>
    new Map(
      (entries ?? [])
        .filter((entry) => entry?._id !== undefined && entry._id !== null)
        .map((entry) => [String(entry._id), entry]),
    );

  private findStored = <T>(storedById: Map<string, T>, id: unknown): T | undefined =>
    id === undefined || id === null ? undefined : storedById.get(String(id));

  private keepStoredValue = <T, K extends keyof T>(target: T, stored: T, key: K): void => {
    if (stored[key] !== undefined) {
      target[key] = stored[key];
    }
  };

  mapToSubDeliveryModel = (dto: SubDeliveryUpdateDto): SubDelivery => {
    const modelInstance = new SubDelivery();
    const subDeliveryKeys = Object.keys(modelInstance) as (keyof SubDelivery)[];

    const subDeliveryModel = new SubDelivery();

    subDeliveryKeys.forEach((key) => {
      if (key in dto) {
        (subDeliveryModel as any)[key] = (dto as any)[key];
      }
    });

    return subDeliveryModel;
  };
}
