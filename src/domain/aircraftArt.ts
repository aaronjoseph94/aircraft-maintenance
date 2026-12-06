/**
 * Responsibility: Chooses the built-in picture for an aircraft type, for an
 *   aircraft without an uploaded photo.
 * Layer: Domain. Pure functions and constants; no I/O, no React.
 * Dependencies: ./aircraftType (shortMake), ./model (Aircraft).
 *
 * Every picture is a 640 x 250 side view, nose left, so swapping one for
 * another never moves a layout. A new type picture is one TYPE_ART entry
 * plus its file in public/branding.
 */
import { shortMake } from "./aircraftType";
import type { Aircraft } from "./model";

/** Every built-in picture's pixel size; an uploaded photo is fitted to it. */
export const AIRCRAFT_PICTURE_BOX = { width: 640, height: 250 } as const;

/** The fields of an aircraft that decide its built-in picture. */
export type AircraftArtType = Pick<Aircraft, "make" | "model" | "helicopter">;

/** A built-in aircraft picture. */
export interface BuiltInArt {
  /** Stable name, e.g. "cessna-182"; "generic" for the stock picture. */
  id: string;
  /** Site path of the WebP file under public/. */
  src: string;
  /** The type the picture shows, e.g. "Cessna 182". */
  label: string;
}

/** A type picture and the aircraft it is drawn for. */
export interface TypeArt extends BuiltInArt {
  /** True when the picture shows this aircraft's type. */
  matches(aircraft: AircraftArtType): boolean;
}

/** The stock picture, for any aircraft no type picture matches. */
export const GENERIC_AIRCRAFT_ART: BuiltInArt = {
  id: "generic",
  src: "/branding/aircraft.webp",
  label: "Aircraft",
};

// Textron Aviation is the registry maker of Cessnas built since 2015.
const CESSNA_MAKERS = new Set(["cessna", "textron"]);
// "182", "182Q", "182 Skylane", "T182T" and "TR182" (the turbo and retractable
// variants), but not "1820" or "172".
const MODEL_182 = /^T?R?182(?!\d)/i;
// "206", "206H", "U206G", "P206", "T206H", "TU206" and "TP206" (the utility,
// Super Skylane and turbo variants), but not "2060", "207" or "208".
const MODEL_206 = /^(?:TU|TP|T|U|P)?206(?!\d)/i;
// "185", "185A" to "185E", "A185E", "A185F" and "A185F Skywagon", but not
// "180", "1850" or "188".
const MODEL_185 = /^A?185(?!\d)/i;
// "441", "441 Conquest" and "441 Conquest II", but not "4410", "414" or "425".
const MODEL_441 = /^441(?!\d)/i;

/** The type pictures, most specific first; the first match is used. */
export const TYPE_ART: readonly TypeArt[] = [
  {
    id: "cessna-182",
    src: "/branding/aircraft-cessna-182.webp",
    label: "Cessna 182",
    matches: (aircraft) => isCessnaModel(aircraft, MODEL_182),
  },
  {
    id: "cessna-206",
    src: "/branding/aircraft-cessna-206.webp",
    label: "Cessna 206",
    matches: (aircraft) => isCessnaModel(aircraft, MODEL_206),
  },
  {
    id: "cessna-185",
    src: "/branding/aircraft-cessna-185.webp",
    label: "Cessna 185",
    matches: (aircraft) => isCessnaModel(aircraft, MODEL_185),
  },
  {
    id: "cessna-441",
    src: "/branding/aircraft-cessna-441.webp",
    label: "Cessna 441",
    matches: (aircraft) => isCessnaModel(aircraft, MODEL_441),
  },
  {
    // Robinson builds only helicopters (R22, R44, R66), so the maker decides.
    id: "robinson",
    src: "/branding/aircraft-robinson.webp",
    label: "Robinson helicopter",
    matches: (aircraft) => makerOf(aircraft) === "robinson",
  },
];

/**
 * The built-in picture for an aircraft's type.
 *
 * @param aircraft - Its make, model and helicopter flag; none for a picture
 *   that stands for no one aircraft, such as a fleet's header.
 * @returns The first {@link TYPE_ART} entry that matches, else
 *   {@link GENERIC_AIRCRAFT_ART}.
 */
export function builtInArtFor(aircraft?: AircraftArtType): BuiltInArt {
  if (!aircraft) return GENERIC_AIRCRAFT_ART;
  return TYPE_ART.find((art) => art.matches(aircraft)) ?? GENERIC_AIRCRAFT_ART;
}

function isCessnaModel(aircraft: AircraftArtType, model: RegExp): boolean {
  return (
    !aircraft.helicopter &&
    CESSNA_MAKERS.has(makerOf(aircraft)) &&
    model.test(aircraft.model.trim())
  );
}

function makerOf(aircraft: AircraftArtType): string {
  return shortMake(aircraft.make).toLowerCase();
}
