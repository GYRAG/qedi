import { PORTS } from "@qedi/shared/node";
import { MOCK_CREDENTIALS } from "./simulator";
import { TbcClient } from "./tbc-client";
import { TbcRail } from "./rail";

export function configuredRail(mode = process.env.TBC_MODE ?? "mock"): TbcRail {
  // MOCK: the full local HTTP simulator. Real: mentor-confirmed zero-money test access.
  // Do not enable sandbox merely by accepting an arbitrary remote URL or credentials.
  if (mode !== "mock") throw new Error("Only TBC_MODE=mock is enabled; TBC zero-real-money test access is not confirmed.");
  return new TbcRail(new TbcClient({
    mode: "mock", baseUrl: `http://127.0.0.1:${PORTS.tbc_mock}`, ...MOCK_CREDENTIALS,
  }));
}
