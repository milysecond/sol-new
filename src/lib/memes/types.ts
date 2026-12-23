export type TextBox = {
  id: string;
  label: string;
  /** normalized 0–1 rect on the image */
  x: number;
  y: number;
  w: number;
  h: number;
  /** impact = classic white stroke; plain = dark text for white caption panels */
  style?: "impact" | "plain";
  align?: "center" | "left" | "right";
  /** relative font size multiplier inside the box */
  fontScale?: number;
};

export type Template = {
  id: string;
  name: string;
  /** preview / blank image URL */
  blank: string;
  source: "memegen" | "local";
  /** default number of caption fields */
  lines: number;
  keywords?: string[];
  example?: { url?: string; text?: string[] };
  /** local only — positioned caption regions */
  boxes?: TextBox[];
  featured?: boolean;
  tag?: string;
};
