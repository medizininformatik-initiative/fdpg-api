import { DataDeliveryGetDto } from '../dto/proposal/data-delivery/data-delivery.dto';
import { DeliveryInfoGetDto } from '../dto/proposal/data-delivery/delivery-info.dto';
import { SubDeliveryGetDto } from '../dto/proposal/data-delivery/sub-delivery.dto';
import { SubDeliveryStatus } from '../enums/data-delivery.enum';
import { ProposalStatus } from '../enums/proposal-status.enum';

// Statuses in which a location sees the data delivery section.
// The same list decides where the FDPG page shows the section (showDmsCommentStatus in the web app).
export const LOCATION_DATA_DELIVERY_STATUSES: readonly ProposalStatus[] = [
  ProposalStatus.ExpectDataDelivery,
  ProposalStatus.DataResearch,
  ProposalStatus.DataCorrupt,
  ProposalStatus.FinishedProject,
  ProposalStatus.ReadyToArchive,
  ProposalStatus.Archived,
];

const DELIVERED_SUB_DELIVERY_STATUSES: readonly SubDeliveryStatus[] = [
  SubDeliveryStatus.DELIVERED,
  SubDeliveryStatus.ACCEPTED,
];

// Fields are copied one by one, so a field added to a Get DTO later does not reach a location unnoticed.
const toLocationSubDelivery = (subDelivery: SubDeliveryGetDto): SubDeliveryGetDto => ({
  _id: subDelivery._id,
  location: subDelivery.location,
  status: subDelivery.status,
  createdAt: subDelivery.createdAt,
  updatedAt: subDelivery.updatedAt,
});

// The counts cover all rows of the delivery, so they are taken before the other locations' rows are removed.
// Only deliveries with a row for the location reach this function, so subDeliveries is set.
const toLocationDeliveryInfo = (deliveryInfo: DeliveryInfoGetDto, location: string): DeliveryInfoGetDto => {
  const subDeliveries = deliveryInfo.subDeliveries;
  const countedRows = subDeliveries.filter((subDelivery) => subDelivery.status !== SubDeliveryStatus.CANCELED);

  return {
    _id: deliveryInfo._id,
    name: deliveryInfo.name,
    deliveryDate: deliveryInfo.deliveryDate,
    status: deliveryInfo.status,
    dms: deliveryInfo.dms,
    manualEntry: deliveryInfo.manualEntry,
    lastSynced: deliveryInfo.lastSynced,
    createdAt: deliveryInfo.createdAt,
    updatedAt: deliveryInfo.updatedAt,
    forwardedOnDate: deliveryInfo.forwardedOnDate,
    fetchedResultsOn: deliveryInfo.fetchedResultsOn,
    subDeliveries: subDeliveries.filter((subDelivery) => subDelivery.location === location).map(toLocationSubDelivery),
    deliveredLocationCount: countedRows.filter((subDelivery) =>
      DELIVERED_SUB_DELIVERY_STATUSES.includes(subDelivery.status),
    ).length,
    locationCount: countedRows.length,
  };
};

const hasRowForLocation = (deliveryInfo: DeliveryInfoGetDto, location: string): boolean =>
  (deliveryInfo.subDeliveries ?? []).some((subDelivery) => subDelivery.location === location);

// Undefined leaves the key out of the response, which is what a location receives outside these statuses.
export const getDataDeliveryForLocation = (
  dataDelivery: DataDeliveryGetDto | null | undefined,
  proposalStatus: ProposalStatus | undefined,
  location: string | undefined,
): DataDeliveryGetDto | undefined => {
  if (!dataDelivery || !location || !LOCATION_DATA_DELIVERY_STATUSES.includes(proposalStatus)) {
    return undefined;
  }

  return {
    dataManagementSite: dataDelivery.dataManagementSite,
    acceptance: dataDelivery.acceptance,
    createdAt: dataDelivery.createdAt,
    updatedAt: dataDelivery.updatedAt,
    deliveryInfos: (dataDelivery.deliveryInfos ?? [])
      .filter((deliveryInfo) => hasRowForLocation(deliveryInfo, location))
      .map((deliveryInfo) => toLocationDeliveryInfo(deliveryInfo, location)),
  };
};
