import { createContext, useContext } from "react";

// The customer whose account the site shows. There is no login in this demo.
export const CustomerContext = createContext({ customer: null, setCustomer: () => {} });
export const useCustomer = () => useContext(CustomerContext);
