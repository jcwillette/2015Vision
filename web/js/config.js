// Sign-in details built into the published page.
//
// Leave these empty in the repository. When the page is published, the publish workflow
// rewrites this file from the repository secrets FIRST_API_USERNAME and FIRST_API_KEY, so the
// live dashboard works on every device without typing anything. With no secrets set, the
// dashboard asks for them in Settings. Same approach as the Friends and Foes repository.
export const BUILT_IN_FIRST_USERNAME = '';
export const BUILT_IN_FIRST_KEY = '';

// Address of the Cloudflare Worker that reads match13 live (see docs/live-xp-setup.md). Leave
// empty here; the publish workflow fills it in from MATCH13_PROXY_URL. When empty, xP comes from
// the files the scheduled job saves.
export const BUILT_IN_MATCH13_URL = '';
