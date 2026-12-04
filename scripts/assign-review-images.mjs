#!/usr/bin/env node

/**
 * Randomly assigns 24 local cat photos to 24 reviews and writes imageFile
 * into src/data/reviews.json.
 *
 * Default paths:
 *   src/data/reviews.json
 *   src/data/review-images/
 *
 * Run:
 *   node scripts/assign-review-images.mjs
 *
 * Optional:
 *   REVIEWS_PATH=... REVIEW_IMAGES_DIR=... node scripts/assign-review-images.mjs
 *
 * Re-run protection:
 *   Existing imageFile values are preserved by default.
 *   To completely redistribute all images:
 *   FORCE_REASSIGN=1 node scripts/assign-review-images.mjs
 */

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import crypto from "node:crypto";

const ROOT = process.cwd();

const REVIEWS_PATH =
  process.env.REVIEWS_PATH ||
  path.join(ROOT, "src/data/reviews.json");

const IMAGES_DIR =
  process.env.REVIEW_IMAGES_DIR ||
  path.join(ROOT, "src/data/review-images");

const FORCE_REASSIGN = process.env.FORCE_REASSIGN === "1";

const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
]);

function shuffle(items) {
  const result = [...items];

  // Fisher-Yates with crypto randomness.
  for (let i = result.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

async function main() {
  const reviewsRaw = await fs.readFile(REVIEWS_PATH, "utf8");
  const reviews = JSON.parse(reviewsRaw);

  if (!Array.isArray(reviews)) {
    throw new Error("reviews.json must contain an array");
  }

  if (reviews.length !== 24) {
    throw new Error(
      `Expected exactly 24 reviews, found ${reviews.length}`
    );
  }

  const entries = await fs.readdir(IMAGES_DIR, { withFileTypes: true });

  const images = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) =>
      ALLOWED_EXTENSIONS.has(path.extname(name).toLowerCase())
    )
    .sort((a, b) =>
      a.localeCompare(b, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );

  if (images.length !== 24) {
    throw new Error(
      `Expected exactly 24 images in ${IMAGES_DIR}, found ${images.length}`
    );
  }

  // Validate existing assignments.
  const existingFiles = new Set();

  if (!FORCE_REASSIGN) {
    for (const review of reviews) {
      if (!review.imageFile) continue;

      if (!images.includes(review.imageFile)) {
        throw new Error(
          `Review ${review.id} refers to missing image: ${review.imageFile}`
        );
      }

      if (existingFiles.has(review.imageFile)) {
        throw new Error(
          `Image is assigned more than once: ${review.imageFile}`
        );
      }

      existingFiles.add(review.imageFile);
    }
  } else {
    for (const review of reviews) {
      delete review.imageFile;

      // Remove old Directus UUID too, otherwise the upload script
      // will think this review is already linked.
      delete review.image;
    }
  }

  const unassignedReviews = reviews.filter(
    (review) => !review.imageFile
  );

  const availableImages = images.filter(
    (image) => !existingFiles.has(image)
  );

  if (unassignedReviews.length !== availableImages.length) {
    throw new Error(
      `Mismatch: ${unassignedReviews.length} reviews need images, ` +
      `but ${availableImages.length} images are available`
    );
  }

  const shuffledImages = shuffle(availableImages);

  unassignedReviews.forEach((review, index) => {
    review.imageFile = shuffledImages[index];
  });

  // Backup before changing JSON.
  const backupPath = `${REVIEWS_PATH}.bak`;
  await fs.writeFile(backupPath, reviewsRaw, "utf8");

  await fs.writeFile(
    REVIEWS_PATH,
    JSON.stringify(reviews, null, 2) + "\n",
    "utf8"
  );

  console.log("\nAssigned photos:\n");

  for (const review of reviews) {
    console.log(
      `${String(review.id).padStart(2, "0")}. ` +
      `${review.name} / ${review.pet} -> ${review.imageFile}`
    );
  }

  console.log(`\nUpdated: ${REVIEWS_PATH}`);
  console.log(`Backup:  ${backupPath}`);

  if (FORCE_REASSIGN) {
    console.log(
      "\nFORCE_REASSIGN=1 was used: previous imageFile/image mappings were cleared."
    );
  }
}

main().catch((error) => {
  console.error("\nERROR:", error.message);
  process.exit(1);
});
