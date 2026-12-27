import { useSyncExternalStore } from "react";

const withoutSignature = () => () => {};
const inCustomer = () => true;
const inServer = () => false;

export function useAfterMount(): boolean {
  return useSyncExternalStore(withoutSignature, inCustomer, inServer);
}
