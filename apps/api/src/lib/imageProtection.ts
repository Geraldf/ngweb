import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ensureDir, pathExists, readJSON, withLock, writeJSON } from "./storage.js";
import type { MediaItem } from "../types.js";

/**
 * Uploaded photos are never served as uploaded. The original is kept in a
 * private folder next to the public "files" folder (it is not under
 * /uploads), and the website only gets resized WebP copies with the EXIF data
 * (camera, GPS) removed, a copyright note in their metadata and a discreet
 * watermark.
 */

export const ORIGINALS_FOLDER = "originals";
const LARGE_WIDTH = 1600;
const THUMB_WIDTH = 800;
const WEBP_QUALITY = 80;
/** Bump when the watermark or its placement changes: existing copies are re-rendered under new filenames, so no cache serves the old ones. */
export const WATERMARK_VERSION = 4;
const WATERMARK_SHARE = 0.3; // watermark width relative to the visible crop width
const CROP_RATIO = 4 / 3; // gallery cards show a centred 4:3 crop (object-fit: cover)
const COPYRIGHT = "© Casa Baia Sant Anna – casa-baia-sant-anna.com";
const watermarkFile = path.resolve(import.meta.dirname, "../../assets/watermark.svg");

let watermarkSvg: Promise<Buffer> | undefined;
const loadWatermark = () => (watermarkSvg ??= readFile(watermarkFile));

export class InvalidImageError extends Error {}

type Variant = { filename: string; width: number; height: number };

type Placement = "bottom" | "grid-crop";

async function renderVariant(input: Buffer, maxWidth: number, filename: string, filesDir: string, placement: Placement): Promise<Variant> {
  const metadata = await sharp(input).metadata();
  // autoOrient holds the dimensions after applying the EXIF orientation.
  const sourceWidth = metadata.autoOrient?.width ?? metadata.width;
  const sourceHeight = metadata.autoOrient?.height ?? metadata.height;
  if (!sourceWidth || !sourceHeight) throw new InvalidImageError("The image has no dimensions.");

  const width = Math.min(maxWidth, sourceWidth);
  const height = Math.round((sourceHeight * width) / sourceWidth);

  // The gallery grid shows a centred 4:3 crop of the thumbnail, so there the
  // watermark goes to the bottom right of that crop ("grid-crop"); on portrait
  // photos that is the lower middle of the file. The large copy for the
  // lightbox shows the whole photo, so its watermark sits at the bottom edge
  // ("bottom"), horizontally still inside the crop so panoramas keep it in view.
  const isWide = width / height > CROP_RATIO;
  const cropWidth = isWide ? Math.round(height * CROP_RATIO) : width;
  const cropHeight = isWide ? height : Math.round(width / CROP_RATIO);
  const cropLeft = Math.round((width - cropWidth) / 2);
  const bottom = placement === "grid-crop" ? Math.round((height + cropHeight) / 2) : height;

  const watermarkWidth = Math.min(Math.max(120, Math.round(cropWidth * WATERMARK_SHARE)), cropWidth - 16);
  const watermark = await sharp(await loadWatermark()).resize({ width: watermarkWidth }).png().toBuffer({ resolveWithObject: true });
  const margin = Math.max(8, Math.round(cropWidth * 0.035));

  const output = await sharp(input, { animated: false })
    .autoOrient()
    .resize({ width, height, fit: "fill" })
    .composite([{
      input: watermark.data,
      left: Math.max(0, cropLeft + cropWidth - watermark.info.width - margin),
      top: Math.max(0, bottom - watermark.info.height - margin),
    }])
    // Without keepMetadata/withMetadata sharp drops all input metadata; withExif
    // writes only the copyright fields below.
    .withExif({ IFD0: { Copyright: COPYRIGHT, Artist: "Casa Baia Sant Anna" } })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();

  await writeFile(path.join(filesDir, filename), output);
  return { filename, width, height };
}

/** Writes the public copies of an image and returns the fields to store on its media item. */
export async function createPublicVariants(input: Buffer, id: string, filesDir: string) {
  try {
    await sharp(input).metadata();
  } catch (error) {
    throw new InvalidImageError(error instanceof Error ? error.message : "Unreadable image.");
  }
  await ensureDir(filesDir);
  const prefix = `${id}-w${WATERMARK_VERSION}`;
  const large = await renderVariant(input, LARGE_WIDTH, `${prefix}-${LARGE_WIDTH}.webp`, filesDir, "bottom");
  const thumb = await renderVariant(input, THUMB_WIDTH, `${prefix}-${THUMB_WIDTH}.webp`, filesDir, "grid-crop");
  return { filename: large.filename, thumbFilename: thumb.filename, mimeType: "image/webp", width: large.width, height: large.height, watermarkVersion: WATERMARK_VERSION };
}

async function removeIfPresent(file: string) {
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

/** Deletes every file that belongs to a media item: public copies and the private original. */
export async function removeMediaFiles(item: MediaItem, filesDir: string) {
  const originalsDir = path.join(path.dirname(filesDir), ORIGINALS_FOLDER);
  await removeIfPresent(path.join(filesDir, item.filename));
  if (item.thumbFilename) await removeIfPresent(path.join(filesDir, item.thumbFilename));
  if (item.originalFilename) await removeIfPresent(path.join(originalsDir, item.originalFilename));
}

const isCurrent = (item: MediaItem) => Boolean(item.originalFilename) && (item.watermarkVersion ?? 1) >= WATERMARK_VERSION;

/**
 * Brings every media item up to the current protection:
 * - items from before image protection still have their original public in
 *   "files": they get copies, then the original moves to the private folder;
 * - items with copies from an older watermark are re-rendered from their
 *   private original, and the old copies are deleted.
 * Safe to run repeatedly; current items are skipped.
 */
export async function protectExistingMedia(indexFile: string, filesDir: string) {
  const originalsDir = path.join(path.dirname(filesDir), ORIGINALS_FOLDER);
  return withLock(indexFile, async () => {
    const items = await readJSON<MediaItem[]>(indexFile, []);
    if (items.every(isCurrent)) return 0;

    await ensureDir(originalsDir);
    const moves: Array<{ from: string; to: string }> = [];
    const staleFiles: string[] = [];
    let converted = 0;
    const updated: MediaItem[] = [];
    for (const item of items) {
      if (isCurrent(item)) {
        updated.push(item);
        continue;
      }
      const source = item.originalFilename ? path.join(originalsDir, item.originalFilename) : path.join(filesDir, item.filename);
      if (!(await pathExists(source))) {
        console.warn(`[images] ${path.basename(source)} is missing; skipped.`);
        updated.push(item);
        continue;
      }
      try {
        const variants = await createPublicVariants(await readFile(source), item.id, filesDir);
        updated.push({ ...item, ...variants, originalFilename: item.originalFilename ?? item.filename });
        if (item.originalFilename) {
          staleFiles.push(path.join(filesDir, item.filename));
          if (item.thumbFilename) staleFiles.push(path.join(filesDir, item.thumbFilename));
        } else {
          moves.push({ from: source, to: path.join(originalsDir, item.filename) });
        }
        converted += 1;
      } catch (error) {
        console.error(`[images] ${path.basename(source)} could not be converted; it stays as it is.`, error);
        updated.push(item);
      }
    }
    // Point the index at the new copies first, then take the originals out of
    // the public folder and drop old copies, so the site never references a
    // missing file.
    await writeJSON(indexFile, updated);
    for (const move of moves) await rename(move.from, move.to);
    for (const file of staleFiles) await removeIfPresent(file);
    return converted;
  });
}
