export type MediaItem = {
  id: string;
  filename: string;
  title: string;
  mimeType: string;
  placement: "library" | "gallery";
  order: number;
  createdAt: string;
  /** Resized, watermarked copy for grids; `filename` is the large copy. */
  thumbFilename?: string;
  /** The uploaded file, kept privately in the "originals" folder. */
  originalFilename?: string;
  width?: number;
  height?: number;
  /** Watermark version of the public copies; older copies are re-rendered at startup. */
  watermarkVersion?: number;
};

export type BookingStatus = "requested" | "reserved" | "booked" | "declined";

export type Booking = {
  id: string;
  arrival: string;
  departure: string;
  status?: BookingStatus;
  name: string;
  email: string;
  guests: number;
  message: string;
  createdAt: string;
  /** Set when the request was declined. */
  declinedAt?: string;
  /** Whether the decline email reached SMTP2GO. */
  declineEmailSent?: boolean;
};

export type BookingFields = Omit<Booking, "id" | "createdAt" | "declinedAt" | "declineEmailSent">;
export type PricingPeriodKey = "april" | "mayEarly" | "mayLate" | "june" | "july" | "august" | "septemberEarly" | "septemberLate" | "october" | "offSeason";
export type Pricing = Record<PricingPeriodKey, number>;
