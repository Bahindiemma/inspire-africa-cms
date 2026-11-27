/**
 * Media Library: move photo credits out of `caption` into `photoCredit`.
 *
 * Until 2026-11-27 a file's `caption` held its photo credit (the website read
 * it as "Photo By: …", and the admin labelled it "Photo credit"). The file now
 * has its own `photoCredit` field and `caption` is a caption again. See
 * src/extensions/upload/strapi-server.ts.
 *
 * Phase 1 (every boot, runs once, store key below):
 *   copy `caption` into `photoCredit` wherever `photoCredit` is empty.
 *   `caption` is NOT touched, so a website that still reads the credit from
 *   `caption` keeps showing the same credits. Nothing is lost or invented.
 *
 * Phase 2 (only with MEDIA_CAPTIONS_CLEAR_CREDITS=true, once the website reads
 *   `photoCredit`): blank `caption` where it is exactly the credit, so the
 *   Caption field stops showing the photographer's name. A caption an editor
 *   has since changed is left alone. Add MEDIA_CAPTIONS_DRY_RUN=true to only
 *   log what would change.
 *
 * Both phases are idempotent: a second run changes nothing.
 */
import type { Core } from '@strapi/strapi';

const FILE_UID = 'plugin::upload.file';
const STORE_KEY = 'media-photo-credits-v1';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const flag = (name: string) => String(process.env[name] || '').toLowerCase() === 'true';

async function allFiles(strapi: Core.Strapi) {
  const files: any[] = [];
  const pageSize = 500;
  for (let start = 0; ; start += pageSize) {
    const page = await strapi.db.query(FILE_UID).findMany({
      select: ['id', 'name', 'caption', 'photoCredit'],
      orderBy: { id: 'asc' },
      offset: start,
      limit: pageSize,
    });
    files.push(...page);
    if (page.length < pageSize) return files;
  }
}

/** Phase 1: copy each caption (today's credit) into the empty photoCredit. */
export async function copyCaptionCreditsToPhotoCredit(strapi: Core.Strapi) {
  const store = strapi.store({ type: 'core', name: 'inspire-africa' });
  if (await store.get({ key: STORE_KEY })) return;
  try {
    const files = await allFiles(strapi);
    let copied = 0;
    for (const f of files) {
      const caption = text(f.caption);
      if (!caption || text(f.photoCredit)) continue;
      await strapi.db.query(FILE_UID).update({ where: { id: f.id }, data: { photoCredit: caption.slice(0, 255) } });
      copied++;
    }
    await store.set({ key: STORE_KEY, value: { at: new Date().toISOString(), copied } });
    strapi.log.info(`[media-photo-credits] copied ${copied} credit(s) from caption into photoCredit (of ${files.length} files)`);
  } catch (e) {
    strapi.log.warn(`[media-photo-credits] could not copy credits: ${(e as Error).message}`);
  }
}

/** Phase 2: blank captions that are only a copy of the credit. Opt-in. */
export async function clearCaptionsThatAreCredits(strapi: Core.Strapi) {
  if (!flag('MEDIA_CAPTIONS_CLEAR_CREDITS')) return;
  const dryRun = flag('MEDIA_CAPTIONS_DRY_RUN');
  try {
    const files = await allFiles(strapi);
    const targets = files.filter((f) => text(f.caption) && text(f.caption) === text(f.photoCredit));
    for (const f of targets) {
      strapi.log.info(`[media-photo-credits] ${dryRun ? 'would clear' : 'clearing'} caption of #${f.id} ${f.name} ("${text(f.caption)}" is its credit)`);
      if (!dryRun) await strapi.db.query(FILE_UID).update({ where: { id: f.id }, data: { caption: null } });
    }
    const noCaption = files.filter((f) => !text(f.caption) || targets.includes(f)).length;
    strapi.log.info(
      `[media-photo-credits] ${dryRun ? 'dry run: would clear' : 'cleared'} ${targets.length} caption(s). ` +
        `${noCaption} file(s) have no Media Library caption; that is allowed (captions are set where a photo is placed). ` +
        'Remove MEDIA_CAPTIONS_CLEAR_CREDITS and recreate the container.'
    );
  } catch (e) {
    strapi.log.warn(`[media-photo-credits] could not clear captions: ${(e as Error).message}`);
  }
}
