/** Appbuilder Personal: is this server started as the Personal product? (no imports: services.ts reads it too) */
export const personalMode = (env: NodeJS.ProcessEnv = process.env): boolean => env.APPBUILDER_PRODUCT?.trim().toLowerCase() === 'personal'
