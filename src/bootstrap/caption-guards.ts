import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

/**
 * A photo with a caption shows it under the photo. A caption is optional, like
 * every other photo field here (Photo credit included) — editors are never
 * blocked from publishing for leaving one blank.
 *
 * Until 2026-11-28, publishing was refused while a photo that shows its
 * caption had none. That blocked real publishes (e.g. a blog post whose cover
 * image had no caption yet) with no way around it short of writing a caption
 * first, so the block was removed. The detection below is kept and still
 * runs on every publish, but only to log which photos have no caption
 * (`strapi.log.info`), never to refuse the publish — useful for seeing what
 * an editor might want to fill in later, without being a gate.
 *
 * Set REQUIRE_PHOTO_CAPTIONS=true to restore the old behaviour (refuse to
 * publish) if the earlier policy is wanted back. Default is unset, i.e. off.
 *
 *  - Page: the hero photo, every audience card and every testimonial card with
 *    a photo can have a "Photo caption" (unless its "Show caption" is off).
 *    The hero's yellow bar (photoCaptionTitle / photoCaptionSub) is an optional
 *    tagline, not the caption.
 *  - Blog Post: the cover image can have an "Image caption" (unless its "Show
 *    caption" is off); every Image block in the body can have its own caption
 *    (unless its "Show caption" is off).
 *
 * The fields are not `required` in the schemas, matching this: a caption is
 * not the photographer credit (the "Photo By:" overlay) and not the alt text.
 *
 * Registered as a document-service middleware: covers the admin's single and
 * bulk publish and the REST API.
 */
const PAGE = 'api::page.page';
const BLOG = 'api::blog-post.blog-post';

const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const hasPhoto = (photo: any, photoUrl?: unknown) => !!photo || filled(photoUrl);

function listOf(items: string[]): string {
  const unique = [...new Set(items)];
  const shown = unique.slice(0, 5).join('; ');
  return unique.length > 5 ? `${shown}; and ${unique.length - 5} more` : shown;
}

/** Plain-English names of the photos on a page draft that have no caption. */
export function missingPageCaptions(sections: any[]): string[] {
  const missing: string[] = [];
  for (const s of sections ?? []) {
    if (s.__component === 'sections.hero') {
      if (!s.centered && s.showCaption !== false && hasPhoto(s.photo, s.photoUrl) && !filled(s.photoCaption)) {
        missing.push('the hero photo ("Photo caption")');
      }
    } else if (s.__component === 'sections.audiences') {
      for (const c of s.cards ?? []) {
        if (c.showCaption !== false && hasPhoto(c.photo, c.photoUrl) && !filled(c.photoCaption)) {
          missing.push(`the photo on the "${c.title || 'untitled'}" card ("Photo caption")`);
        }
      }
    } else if (s.__component === 'sections.testimonials') {
      for (const c of s.items ?? []) {
        if (hasPhoto(c.photo) && !filled(c.photoCaption)) {
          missing.push(`the photo on ${c.name ? `${c.name}'s` : 'a'} testimonial card ("Photo caption")`);
        }
      }
    }
  }
  return missing;
}

/** Plain-English names of the photos on a blog post draft that have no caption. */
export function missingPostCaptions(post: any): string[] {
  const missing: string[] = [];
  if (post?.heroImage && post.showHeroCaption !== false && !filled(post.heroImageCaption)) {
    missing.push('the cover image ("Image caption")');
  }
  (post?.body ?? []).forEach((b: any, i: number) => {
    if (b.__component === 'blocks.image' && b.image && b.showCaption !== false && !filled(b.caption)) {
      missing.push(`the Image block ${i + 1} in the body ("caption")`);
    }
  });
  return missing;
}

const requireCaptions = () => String(process.env.REQUIRE_PHOTO_CAPTIONS || '').toLowerCase() === 'true';

/**
 * Refuses the publish only when REQUIRE_PHOTO_CAPTIONS=true. Otherwise just
 * logs the photos with no caption and lets the publish go ahead — captions
 * stay optional.
 */
function handleMissing(strapi: Core.Strapi, uid: string, documentId: string, missing: string[]): void {
  if (!missing.length) return;
  if (requireCaptions()) {
    throw new errors.ValidationError(
      `Every photo on the website needs a caption. Add one before publishing: ${listOf(missing)}. ` +
        `A caption is one short line saying what the photo shows. It is not the photographer credit.`
    );
  }
  strapi.log.info(`[caption-guards] ${uid} ${documentId}: publishing without a caption on ${listOf(missing)}.`);
}

export function registerCaptionGuards(strapi: Core.Strapi) {
  strapi.documents.use(async (ctx: any, next: any) => {
    if (ctx.action !== 'publish') return next();
    const { documentId, locale } = ctx.params ?? {};
    if (!documentId) return next();

    if (ctx.uid === PAGE) {
      const draft: any = await strapi.documents(PAGE).findOne({
        documentId,
        locale,
        status: 'draft',
        populate: {
          sections: {
            on: {
              'sections.hero': { populate: { photo: { fields: ['id'] } } },
              'sections.audiences': { populate: { cards: { populate: { photo: { fields: ['id'] } } } } },
              'sections.testimonials': { populate: { items: { populate: { photo: { fields: ['id'] } } } } },
            },
          },
        },
      } as any);
      handleMissing(strapi, PAGE, documentId, missingPageCaptions(draft?.sections ?? []));
    }

    if (ctx.uid === BLOG) {
      const draft: any = await strapi.documents(BLOG).findOne({
        documentId,
        locale,
        status: 'draft',
        populate: {
          heroImage: { fields: ['id'] },
          body: { on: { 'blocks.image': { populate: { image: { fields: ['id'] } } } } },
        },
      } as any);
      handleMissing(strapi, BLOG, documentId, missingPostCaptions(draft));
    }

    return next();
  });
}
