// Empty until the periodic-table licence review (docs/flows/memory-labs.md Q10) and Hindi element names are signed off.
export interface SearchElement {
  z: number;
  symbol: string;
  name_en: string;
}

export const searchElements: readonly SearchElement[] = [];
