/**
 * Responsibility: Draws an aircraft's picture: the photo uploaded for it, or
 *   the built-in picture when it has none or it cannot be shown yet.
 * Layer: UI. React component; reads the photo through a file link.
 * Dependencies: react, src/domain (model, aircraftArt), ./FileLink.tsx,
 *   ./design.tsx, src/styles/aircraftPicture.css.
 *
 * Both pictures are drawn in the same fixed box, so a screen's layout is the
 * same with or without a photo, before and after it loads.
 */
import { useState } from "react";
import { AIRCRAFT_PICTURE_BOX } from "../domain/aircraftArt";
import type { Aircraft } from "../domain/model";
import { AircraftArt } from "./design";
import { useFileLink } from "./FileLink";
import "../styles/aircraftPicture.css";

const DEFAULT_WIDTH = 128;

/** What a screen passes to draw an aircraft's picture. */
export interface AircraftPictureProps {
  /**
   * The aircraft; `hasPhoto` says whether it has an uploaded photo, and its
   * make, model and `helicopter` pick the built-in picture.
   */
  aircraft: Pick<
    Aircraft,
    "uuid" | "registration" | "hasPhoto" | "make" | "model" | "helicopter"
  >;
  /** In CSS pixels; defaults to 128. The height follows the 640:250 box. */
  width?: number;
  /** Added to the `<img>`, as AircraftArt adds it. */
  className?: string;
}

/**
 * An aircraft's picture, wherever the built-in picture is shown.
 *
 * @returns One `<img>` in a 640:250 box. The uploaded photo is fitted inside
 *   the box, never cropped or stretched, and is named "<registration>
 *   aircraft"; without a photo, while its link loads, offline, when it may
 *   not be opened or when it fails to load, the decorative picture
 *   {@link AircraftArt} draws for the aircraft.
 */
export function AircraftPicture(props: AircraftPictureProps) {
  if (!props.aircraft.hasPhoto) return <BuiltIn {...props} />;
  return <Uploaded {...props} />;
}

function BuiltIn({ aircraft, width, className }: AircraftPictureProps) {
  return (
    <AircraftArt aircraft={aircraft} width={width} className={className} />
  );
}

// A link that will not load (the photo was removed on another device) gives
// way to the built-in picture, never a broken image.
function Uploaded(props: AircraftPictureProps) {
  const { aircraft, width = DEFAULT_WIDTH, className } = props;
  const { url } = useFileLink({ kind: "aircraftPhoto", id: aircraft.uuid });
  const [broken, setBroken] = useState("");
  if (!url || url === broken) return <BuiltIn {...props} />;
  const height = Math.round(
    (width * AIRCRAFT_PICTURE_BOX.height) / AIRCRAFT_PICTURE_BOX.width,
  );
  return (
    <img
      src={url}
      alt={`${aircraft.registration} aircraft`}
      decoding="async"
      width={width}
      height={height}
      onError={() => setBroken(url)}
      className={["ds-aircraft-art", "aircraft-picture", className]
        .filter(Boolean)
        .join(" ")}
    />
  );
}
