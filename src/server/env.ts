import path from "node:path";
import { z } from "zod";

const schema = z.object({
  ANTHROPIC_API_KEY: z.string().optional(),
  USEAPI_TOKEN: z.string().optional(),
  SHOPEE_APP_ID: z.string().optional(),
  SHOPEE_APP_SECRET: z.string().optional(),
  FB_GRAPH_VERSION: z.string().default("v26.0"),
  DATA_DIR: z.string().optional(),
});

const parsed = schema.parse(process.env);
const blankToUndefined = (v?: string) => (v && v.trim() ? v.trim() : undefined);

export const env = {
  anthropicApiKey: blankToUndefined(parsed.ANTHROPIC_API_KEY),
  useapiToken: blankToUndefined(parsed.USEAPI_TOKEN),
  shopeeAppId: blankToUndefined(parsed.SHOPEE_APP_ID),
  shopeeAppSecret: blankToUndefined(parsed.SHOPEE_APP_SECRET),
  fbGraphVersion: parsed.FB_GRAPH_VERSION,
  // turbopackIgnore: đường dẫn do người dùng cấu hình, không phải tệp cần đóng gói.
  dataDir: path.resolve(/*turbopackIgnore: true*/ blankToUndefined(parsed.DATA_DIR) ?? "data"),
};

export const paths = {
  db: path.join(env.dataDir, "app.db"),
  secretKey: path.join(env.dataDir, "secret.key"),
  media: path.join(env.dataDir, "media"),
  mediaDir: (...parts: string[]) => path.join(env.dataDir, "media", ...parts),
};
