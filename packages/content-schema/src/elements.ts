import data from './elements.json';

export interface SearchElement {
  z: number;
  symbol: string;
  name_en: string;
}

export const searchElements: readonly SearchElement[] = data.elements.map((element) => ({
  z: element.z,
  symbol: element.symbol,
  name_en: element.name_en,
}));
