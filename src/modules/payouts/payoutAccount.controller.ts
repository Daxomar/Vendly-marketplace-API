// Payout details check, for resellers and vendors alike (same handlers on both routers).
import { Request, Response } from "express";
import * as payoutAccount from "./payoutAccount.service.js";
import { ok } from "../../utils/respond.js";

// GET .../payout-banks?method=momo|bank
export async function banks(req: Request, res: Response) {
  ok(res, await payoutAccount.payoutBanks((req as any).validated.query.method));
}

// POST .../payout-check { bankCode, accountNumber } → { accountName }
export async function check(req: Request, res: Response) {
  ok(res, await payoutAccount.lookUp(req.body));
}
