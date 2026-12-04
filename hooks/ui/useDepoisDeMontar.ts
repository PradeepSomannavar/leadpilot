import { useSyncExternalStore } from "react";

const withoutSignature = () => () => {};
const inCustomer = () => true;
const inServer = () => false;

export function useDepoisDeMontar(): boolean {
  return useSyncExternalStore(withoutSignature, inCustomer, inServer);
}
