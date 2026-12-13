declare global {
  namespace NodeJS {
    export interface ProcessEnv {
      PHONE_NUMBER?: string;
      DISCORD_WEBHOOK_URL?: string;
      PORT?: string;
      DB_PATH?: string;
    }
  }
}

export {};
