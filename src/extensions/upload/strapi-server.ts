/**
 * Media Library: a photo's Caption and its Photo credit are two separate fields.
 *
 *  - `caption` (Strapi's own field) is the caption: one line saying what the
 *    photo shows.
 *  - `photoCredit` (added here) is who took it, e.g. "Qwerqu Mcbrew / Unsplash".
 *    The website shows it over the photo as "Photo By: …".
 *
 * Neither is mandatory. A photo with no known photographer stays uncredited
 * (crediting the wrong person is worse than crediting nobody), and the
 * caption rule for publishing lives on each placement (see
 * src/bootstrap/caption-guards.ts), not on the Media Library file.
 *
 * The upload plugin saves only the fields it knows, so `updateFileInfo` (the
 * Details dialog and the REST "update file info" call) and `upload` (a new
 * upload) are wrapped to save `photoCredit` too. The dialog field
 * itself is added by patches/@strapi+upload+5.46.1.patch.
 */

const FILE_UID = 'plugin::upload.file';

/** Trimmed text, or null for blank. Undefined means "not sent: leave as is". */
function normalise(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text.slice(0, 255);
}

export default (plugin: any) => {
  plugin.contentTypes.file.schema.attributes.photoCredit = {
    type: 'string',
    configurable: false,
    required: false,
  };

  const createUploadService = plugin.services.upload;
  plugin.services.upload = (deps: any) => {
    const service = createUploadService(deps);
    const strapi = deps.strapi;

    // `upload` builds each file through its own internal formatFileInfo, so
    // the credit is saved on the created files afterwards. fileInfo is one
    // object for one file, or an array in the same order as the files.
    const upload = service.upload;
    service.upload = async (args: any, opts?: any) => {
      const created = await upload(args, opts);
      const info = args?.data?.fileInfo;
      const list = Array.isArray(created) ? created : [created];
      for (let i = 0; i < list.length; i++) {
        const credit = normalise((Array.isArray(info) ? info[i] : info)?.photoCredit);
        if (credit === undefined || !list[i]?.id) continue;
        await strapi.db.query(FILE_UID).update({ where: { id: list[i].id }, data: { photoCredit: credit } });
        list[i].photoCredit = credit;
      }
      return created;
    };

    const updateFileInfo = service.updateFileInfo;
    // The credit is written first, then the plugin's own update runs. That
    // update is what announces the change (the website's media revalidation
    // hangs off it), so the site refetches a file that already has the credit.
    service.updateFileInfo = async (id: any, fileInfo: any = {}, opts?: any) => {
      const credit = normalise(fileInfo?.photoCredit);
      if (credit !== undefined) {
        const exists = await strapi.db.query(FILE_UID).findOne({ where: { id }, select: ['id'] });
        if (exists) {
          await strapi.db.query(FILE_UID).update({ where: { id }, data: { photoCredit: credit } });
        }
      }
      return updateFileInfo(id, fileInfo, opts);
    };

    return service;
  };

  return plugin;
};
