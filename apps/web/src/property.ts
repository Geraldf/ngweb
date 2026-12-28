// Facts about the holiday home that the page header and the structured data
// for Google (see vite.config.ts) share.

/** Italian registration numbers; an empty value is not shown anywhere. */
export const registration = {
  /** Codice Identificativo Nazionale */
  cin: "IT090091C2000R0578",
  /** Identificativo Unico Numerico (Region Sardinia) */
  iun: "R0578",
};

export const registrationNumbers = [
  { label: "CIN", value: registration.cin },
  { label: "IUN", value: registration.iun },
].filter(({ value }) => value);

const siteUrl = "https://www.casa-baia-sant-anna.com";

/**
 * Photos listed in the structured data. The build gives them stable URLs under
 * /photos/ (other assets get a hash). Google wants at least eight, including a
 * bedroom, a bathroom and a common area.
 */
export const structuredDataPhotos = [
  "Terassse.jpg",
  "Wohnen_Kueche.jpg",
  "Schlafzimmer.jpg",
  "Kinderzimmer.jpg",
  "BadeZimmer.jpeg",
  "Ausstattung.jpg",
  "Garten.jpg",
  "Parken.jpg",
];

const amenity = (name: string, value: boolean | string) => ({ "@type": "LocationFeatureSpecification", name, value });

/** https://developers.google.com/search/docs/appearance/structured-data/vacation-rental */
export const vacationRental = {
  "@context": "https://schema.org",
  "@type": "VacationRental",
  additionalType: "House",
  // Must never change, even if the name of the house does.
  identifier: "casa-baia-sant-anna",
  name: "Casa Baia Sant Anna",
  description: "Privates Ferienhaus mit Pool für bis zu vier Personen nahe dem Strand von Baia Sant Anna.",
  url: `${siteUrl}/`,
  image: [`${siteUrl}/social-preview.jpg`, ...structuredDataPhotos.map((name) => `${siteUrl}/photos/${name}`)],
  address: { "@type": "PostalAddress", addressLocality: "Baia Sant Anna", addressRegion: "Sardegna", addressCountry: "IT" },
  latitude: 40.6855258,
  longitude: 9.7383962,
  knowsLanguage: ["de-DE"],
  containsPlace: {
    "@type": "Accommodation",
    additionalType: "EntirePlace",
    occupancy: { "@type": "QuantitativeValue", value: 4 },
    numberOfBedrooms: 2,
    numberOfBathroomsTotal: 1,
    bed: [
      { "@type": "BedDetails", numberOfBeds: 1, typeOfBed: "Double" },
      { "@type": "BedDetails", numberOfBeds: 2, typeOfBed: "Single" },
    ],
    // Google only accepts its own English names here.
    amenityFeature: [
      ...["ac", "heating", "kitchen", "microwave", "ovenStove", "patio", "pool", "tv", "wifi"].map((name) => amenity(name, true)),
      ...["petsAllowed", "smokingAllowed", "instantBookable"].map((name) => amenity(name, false)),
      amenity("internetType", "Free"),
      amenity("poolType", "Outdoor"),
      ...registrationNumbers.map(({ label, value }) => amenity("licenseNum", `${label}: ${value}`)),
    ],
  },
};
