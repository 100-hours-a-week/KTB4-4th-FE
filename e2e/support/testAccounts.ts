// .env.local에서 E2E 테스트 계정과 대화방 번호를 읽는 유틸 함수 모음
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const ENV_FILE_PATH = path.resolve(__dirname, "../../.env.local");
const AUTH_DIRECTORY = path.resolve(__dirname, "../.auth");

export type TestUser = "A" | "B";

export function getAuthStatePath(user: TestUser) {
  return path.join(AUTH_DIRECTORY, `user-${user.toLowerCase()}.json`);
}

function readRequiredValue(name: string) {
  const env = existsSync(ENV_FILE_PATH) ? parseEnv(readFileSync(ENV_FILE_PATH, "utf8")) : {};
  const value = env[name];

  if (!value) throw new Error(`.env.local에 ${name} 값을 입력해 주세요.`);

  return value;
}

export function getTestAccount(user: TestUser) {
  return {
    loginId: readRequiredValue(`E2E_USER_${user}_LOGIN_ID`),
    password: readRequiredValue(`E2E_USER_${user}_PASSWORD`),
  };
}

export function getChatRoomId() {
  return readRequiredValue("E2E_CHAT_ROOM_ID");
}
