import { RowDataPacket } from "mysql2";

export interface MenuItem {
  id: number;
  label: string;
  icon: string;
  route: string | null;
  submenu: MenuItem[];
}

export interface MenuRow extends RowDataPacket {
  id: number;
  label: string;
  icon: string;
  route: string | null;
  parent_id: number | null;
  display_order: number;
}

export interface Dropdown {
  id: number | string;
  text: string;
  hoverText?: string;
  disabled?: boolean;
}

export interface DropdownRow extends RowDataPacket {
  id: number | string;
  dropdown_name: string;
  dropdown_description: string | null;
}