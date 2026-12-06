/** Championships and their classes. A class is a list of car models; a run is in the class that lists its car. */

export interface ClassCar {
  name: string;
  /** What insuring this car costs, as the organiser writes it ("5,000"); empty for none. Used for owner entries. */
  insurance: string;
}

export interface ChampClass {
  id: string;
  name: string;
  cars: ClassCar[];
}

export interface Championship {
  id: string;
  name: string;
  /** Every car is its own class, named after the car. */
  oneCarPerClass: boolean;
  classes: ChampClass[];
}

export const MAX_CLASSES = 12;
export const MAX_CLASS_CARS = 60;

/** The class listing this car, or null. */
export function classOf(classes: ChampClass[] | undefined, car: string | null | undefined): string | null {
  if (!car || !classes?.length) return null;
  const k = car.trim().toLowerCase();
  return classes.find((c) => c.cars.some((x) => x.name.trim().toLowerCase() === k))?.name ?? null;
}

/** The car lines of a class box: one "Name | insurance" per line. */
export const carsToText = (cars: ClassCar[]) => cars.map((c) => (c.insurance ? `${c.name} | ${c.insurance}` : c.name)).join("\n");
export function carsFromText(text: string): ClassCar[] {
  const out: ClassCar[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [name, ...rest] = line.split("|");
    const n = name.trim().slice(0, 60);
    if (n && !out.some((c) => c.name.toLowerCase() === n.toLowerCase())) out.push({ name: n, insurance: rest.join("|").trim().slice(0, 30) });
  }
  return out.slice(0, MAX_CLASS_CARS);
}

/** An insurance price as shown: 5000 becomes $5000; a price that already has a currency sign is left alone. */
export const dollars = (price: string) => (/^\d/.test(price.trim()) ? "$" + price.trim() : price.trim());
