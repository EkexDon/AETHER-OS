/** Unit conversion: every unit as a factor to its base, temperature by formula. */
interface Unit {
  name: string;
  /** Multiply to get the base unit. */
  factor: number;
  offset?: number;
}

export const UNITS: Record<string, Record<string, Unit>> = {
  Length: {
    mm: { name: "Millimetres", factor: 0.001 },
    cm: { name: "Centimetres", factor: 0.01 },
    m: { name: "Metres", factor: 1 },
    km: { name: "Kilometres", factor: 1000 },
    in: { name: "Inches", factor: 0.0254 },
    ft: { name: "Feet", factor: 0.3048 },
    yd: { name: "Yards", factor: 0.9144 },
    mi: { name: "Miles", factor: 1609.344 },
  },
  Weight: {
    g: { name: "Grams", factor: 0.001 },
    kg: { name: "Kilograms", factor: 1 },
    t: { name: "Tonnes", factor: 1000 },
    oz: { name: "Ounces", factor: 0.028349523125 },
    lb: { name: "Pounds", factor: 0.45359237 },
  },
  Temperature: {
    C: { name: "Celsius", factor: 1, offset: 273.15 },
    F: { name: "Fahrenheit", factor: 5 / 9, offset: 459.67 * (5 / 9) },
    K: { name: "Kelvin", factor: 1 },
  },
  Data: {
    B: { name: "Bytes", factor: 1 },
    KB: { name: "Kilobytes", factor: 1e3 },
    MB: { name: "Megabytes", factor: 1e6 },
    GB: { name: "Gigabytes", factor: 1e9 },
    TB: { name: "Terabytes", factor: 1e12 },
    KiB: { name: "Kibibytes", factor: 1024 },
    MiB: { name: "Mebibytes", factor: 1024 ** 2 },
    GiB: { name: "Gibibytes", factor: 1024 ** 3 },
  },
  Speed: {
    "km/h": { name: "Kilometres per hour", factor: 1 / 3.6 },
    "m/s": { name: "Metres per second", factor: 1 },
    mph: { name: "Miles per hour", factor: 0.44704 },
    kn: { name: "Knots", factor: 0.514444 },
  },
  Volume: {
    ml: { name: "Millilitres", factor: 0.001 },
    l: { name: "Litres", factor: 1 },
    tsp: { name: "Teaspoons (US)", factor: 0.00492892159375 },
    cup: { name: "Cups (US)", factor: 0.2365882365 },
    gal: { name: "Gallons (US)", factor: 3.785411784 },
  },
  Time: {
    ms: { name: "Milliseconds", factor: 0.001 },
    s: { name: "Seconds", factor: 1 },
    min: { name: "Minutes", factor: 60 },
    h: { name: "Hours", factor: 3600 },
    d: { name: "Days", factor: 86400 },
    wk: { name: "Weeks", factor: 604800 },
  },
};

/** Convert a value inside one group of {@link UNITS}. */
export function convert(group: string, value: number, from: string, to: string): number {
  const [a, b] = [UNITS[group][from], UNITS[group][to]];
  return (value * a.factor + (a.offset ?? 0) - (b.offset ?? 0)) / b.factor;
}
