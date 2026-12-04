#!/usr/bin/env node

/**
 * Upload review photos to Directus and write their file UUIDs into reviews.json.
 *
 * Usage:
 *   DIRECTUS_URL=https://cms.example.com \
 *   DIRECTUS_TOKEN=... \
 *   node scripts/upload-review-images.mjs
 *
 * Expected structure:
 *   src/data/reviews.json
 *   src/data/review-images/
 *     01.jpg
 *     02.jpg
 *     ...
 *
 * Each review can optionally specify:
 *   "imageFile": "01.jpg"
 *
 * If imageFile is omitted, the script uses NN.jpg / NN.jpeg / NN.png / NN.webp
 * based on the review id.
 */

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { Blob } from "node:buffer";

const ROOT = process.cwd();
const REVIEWS_PATH =
  process.env.REVIEWS_PATH || path.join(ROOT, "src/data/reviews.json");
const IMAGES_DIR =
  process.env.REVIEW_IMAGES_DIR || path.join(ROOT, "src/data/review-images");

const DIRECTUS_URL = (process.env.DIRECTUS_URL || "").replace(/\/$/, "");
const DIRECTUS_TOKEN = process.env.DIRECTUS_TOKEN || "";

if (!DIRECTUS_URL) {
  throw new Error("DIRECTUS_URL is required");
}
if (!DIRECTUS_TOKEN) {
  throw new Error("DIRECTUS_TOKEN is required");
}

const mimeByExt = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveImagePath(review) {
  if (review.imageFile) {
    const explicit = path.join(IMAGES_DIR, review.imageFile);
    if (!(await fileExists(explicit))) {
      throw new Error(
        `Image not found for review ${review.id}: ${review.imageFile}`
      );
    }
    return explicit;
  }

  const stem = String(review.id).padStart(2, "0");
  for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
    const candidate = path.join(IMAGES_DIR, `${stem}${ext}`);
    if (await fileExists(candidate)) return candidate;
  }

  throw new Error(
    `No image found for review ${review.id}. ` +
      `Add imageFile to reviews.json or create ${stem}.jpg`
  );
}

async function uploadToDirectus(imagePath, review) {
  const ext = path.extname(imagePath).toLowerCase();
  const mime = mimeByExt[ext];
  if (!mime) throw new Error(`Unsupported image format: ${ext}`);

  const bytes = await fs.readFile(imagePath);
  const form = new FormData();

  const safePet = String(review.pet || "cat")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

  const uploadName = `review-${String(review.id).padStart(2, "0")}-${safePet}${ext}`;

  form.append("file", new Blob([bytes], { type: mime }), uploadName);
  form.append("title", `Review — ${review.name || ""} и ${review.pet || ""}`.trim());

  const response = await fetch(`${DIRECTUS_URL}/files`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DIRECTUS_TOKEN}`,
    },
    body: form,
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      `Directus upload failed (${response.status}): ${JSON.stringify(body)}`
    );
  }

  const fileId = body?.data?.id;
  if (!fileId) {
    throw new Error(`Directus returned no file UUID: ${JSON.stringify(body)}`);
  }

  return fileId;
}

async function main() {
  const raw = await fs.readFile(REVIEWS_PATH, "utf8");
  const reviews = JSON.parse(raw);

  if (!Array.isArray(reviews)) {
    throw new Error("reviews.json must contain an array");
  }

  let changed = false;

  for (const review of reviews) {
    if (!review.id) {
      console.warn("Skipping review without id");
      continue;
    }

    if (review.image) {
      console.log(`✓ ${review.id}: already linked -> ${review.image}`);
      continue;
    }

    const imagePath = await resolveImagePath(review);

    console.log(
      `Uploading ${path.basename(imagePath)} for ${review.name || "?"} / ${
        review.pet || "?"
      }...`
    );

    const fileId = await uploadToDirectus(imagePath, review);
    review.image = fileId;
    changed = true;

    console.log(`  -> ${fileId}`);
  }

  if (changed) {
    await fs.writeFile(
      REVIEWS_PATH,
      JSON.stringify(reviews, null, 2) + "\n",
      "utf8"
    );
    console.log(`\nUpdated: ${REVIEWS_PATH}`);
  } else {
    console.log("\nNothing to update.");
  }
}

main().catch((error) => {
  console.error("\nERROR:", error.message);
  process.exit(1);
});
