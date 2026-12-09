/** Each page load is either the RSMA website or Flagman (steward, team and driver pages), never both:
 *  only that side's styles and scripts are loaded, and links between the two are full page loads. */
export const isFlagmanPath = (path: string) => /^\/session\/[^/]+\/(driver|steward|team\/[^/]+)\/?$/.test(path);
export const FLAGMAN = isFlagmanPath(location.pathname);
/** Class-name prefix of the side this page belongs to: `r` for Flagman, `s` for the website. */
export const PFX = FLAGMAN ? "r" : "s";
/** Prefix of the colour/size variables on this side: `--r-*` for Flagman, `--sk-*` for the website. */
export const VARP = FLAGMAN ? "r" : "sk";
