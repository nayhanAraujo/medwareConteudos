export type MrdTarget='ux'|'flex'
export interface MrdField {name:string; label:string; unit?:string; group?:string; section?:string; sectionOrder?:number; unlinked?:boolean; measure?:boolean; sample?:string; native?:boolean; inBody?:boolean}
export interface MrdSource {name:string; target:MrdTarget; fields:MrdField[]; warnings?:string[]; revision?:string|number; body?:string; destinations?:string[]}
export interface MrdCellOrigin {row:number;col:number;blank?:boolean}
export interface MrdElement {kind:'text'|'table'|'memo'|'other'; x:number;y:number;width:number;height:number;text:string;variable?:string;font?:string;size?:number;bold?:boolean;italic?:boolean;underline?:boolean;color?:string;align?:'left'|'center'|'right';cells?:string[][];widths?:number[];heights?:number[];border?:boolean;grid?:{origins:MrdCellOrigin[][];key?:number|string};raw?:any}
export interface MrdPage {number:number;elements:MrdElement[];raw?:any}
export interface MrdDocument {width:number;height:number;pages:MrdPage[];raw?:any}
