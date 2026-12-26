declare const __APP_BUILD_STAMP__: string | undefined;

export const APP_BUILD_STAMP =
  typeof __APP_BUILD_STAMP__ === 'string' && __APP_BUILD_STAMP__.trim()
    ? __APP_BUILD_STAMP__.trim()
    : 'dev';
