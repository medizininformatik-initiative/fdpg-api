import type { OfferedDataHolderDto } from 'src/modules/data-source-config/dto/data-source-config.dto';
import type { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';

/**
 * The data-holder line of a configured part for the PDF (FDPG-26). No chosen data holders means "All data
 * holders", the default; that line is printed only where the data source has more than one data holder. A chosen
 * data holder whose name is not found is printed by its id.
 * @param chosenIds the part's `dataHolderIds`
 * @param holders the data source's data holders with their names, as researchers see them
 */
export const printDataHolderChoice = (
  chosenIds: readonly string[] | undefined,
  holders: readonly OfferedDataHolderDto[],
): { all: boolean; names: LocalizedTextDto[] } | undefined => {
  if (chosenIds?.length) {
    const names = new Map(holders.map((holder) => [holder._id, holder.name]));
    return { all: false, names: chosenIds.map((id) => names.get(id) ?? { de: id, en: id }) };
  }
  return holders.length > 1 ? { all: true, names: [] } : undefined;
};
