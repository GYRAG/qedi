export const PORTS = {
  web: 5173,
  bank: 4000,
  shop_a: 4101,
  shop_b: 4102,
  shop_c: 4103,
  agent: 4200,
  tbc_mock: 4300,
} as const;

export const URLS = {
  web: "http://localhost:5173",
  bank: "http://localhost:4000",
  shop_a: "http://localhost:4101",
  shop_b: "http://localhost:4102",
  shop_c: "http://localhost:4103",
  agent: "http://localhost:4200",
  tbc_mock: "http://localhost:4300",
} as const;

export const SHOP_IDS = ["shop_a", "shop_b", "shop_c"] as const;
export const CUSTOMER_ID = "cus_demo";
export const AGENT_ID = "agent_demo";
export const DELIVERY_REF = "addr_demo_home";
