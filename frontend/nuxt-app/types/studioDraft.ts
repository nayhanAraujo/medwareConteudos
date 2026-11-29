export interface StudioImportedElement { position: number; properties: Record<string, unknown> }
export interface NormalityRange { sexo:string; min:number|null; max:number|null; classe?:string|null }
export interface StudioNormality { origem:"personalizada"|"referencia"; formato:"faixas"|"classes"|"mista"|"comentario"; referencia:number|null; faixas:NormalityRange[]|null; comentario:string|null }
export interface StudioItem { normality?:StudioNormality|null; id: string; codVariavel: number | null; descricao?: string | null; exibirGrafico: boolean; normalidadeOverride?: string | null; imported?: StudioImportedElement | null }
export interface StudioSection { id: string; nome: string; coluna: 1 | 2; itens: StudioItem[]; codSecao?: number | null; imported?: StudioImportedElement | null }
export interface StudioDocument { nome: string; secoes: StudioSection[]; modeloOrigem?: number | null; versaoOrigem?: number | null; importedJson?: {root: Record<string,unknown>; components: StudioImportedElement[]; fileName: string} | null }
export interface StudioDraft { id: string; revision: number; archived: boolean; document: StudioDocument; updatedAt: string }
export interface StudioVariable { referencias?:(NormalityRange & {referencia:number; titulo:string; nota?:string; ano?:number; idadeMin?:number; idadeMax?:number})[]; codVariavel: number; nome: string; sigla: string; grupo?: string; codGrupo?: number; unidade?: string; formula?: string; normalidade?: string; classificacoes?: string; dependencias?: number[] }
export interface StudioRevision { revision: number; commandId: string; type: string; source: string; group: string; description: string; createdAt: string; document: StudioDocument }
