// Public links the frontend serves. Built in one place so the format can
// change without hunting through services.
import { env } from "../config/env.js";

// A reseller's store: vendly.com/s/7KQ3MX/gadgets
export const storeUrl = (resellerCode: string, storeSlug: string) => `${env.FRONTEND_URL}/s/${resellerCode}/${storeSlug}`;

// One product in a store: vendly.com/s/7KQ3MX/gadgets/p/iphone-15
export const productUrl = (resellerCode: string, storeSlug: string, productSlug: string) =>
  `${storeUrl(resellerCode, storeSlug)}/p/${productSlug}`;

// A reseller's page listing all their stores: vendly.com/s/7KQ3MX
export const resellerHubUrl = (resellerCode: string) => `${env.FRONTEND_URL}/s/${resellerCode}`;

// A vendor's join link for resellers: vendly.com/join/TECHHUB
export const joinUrl = (vendorCode: string) => `${env.FRONTEND_URL}/join/${vendorCode}`;
export const orderUrl = (code: string, token: string) => `${env.FRONTEND_URL}/order/${code}?t=${token}`;
