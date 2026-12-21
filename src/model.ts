// Tipi di dominio di Codex: voci della LOD, revisioni, spedizioni e journal.

export type Direzione = 'uscita' | 'ingresso';

/** File fisico sul server (Codex lo legge soltanto). */
export interface FileRef {
  /** Percorso relativo alla cartella del progetto, con separatore "\". */
  path: string;
  name: string;
  /** Estensione minuscola senza punto. */
  ext: string;
  size: number;
  mtime: number;
}

/** Campi modificabili di una voce della LOD (da Excel o dal sito). */
export interface VoceData {
  codice: string;
  direzione: Direzione;
  titolo: string;
  area: string;
  pacchetto: string;
  /** Date ISO "AAAA-MM-GG" ("" se assenti). */
  dataPrevista: string;
  dataConcordata: string;
  /** Stato inserito a mano (es. stato di approvazione del cliente, "N/A"). */
  stato: string;
  note: string;
  tag: string[];
  campi: Record<string, string>;
  /**
   * Fasi di consegna (es. Preliminary, poi Final), ognuna con le sue date. Vuoto = una sola scadenza,
   * quella di dataPrevista/dataConcordata; se ci sono fasi, valgono le loro date.
   */
  fasi: Fase[];
}

/** Fase di consegna di un documento, con le sue date. */
export interface Fase {
  /** Identificativo stabile: le consegne vi fanno riferimento. */
  id: string;
  /** Nome della fase, di solito uno degli stati (es. "Preliminary (PRE)"). */
  nome: string;
  /** Descrizione, es. il titolo della riga Excel ("PRELIMINARY FOUNDATION LOAD"). */
  descrizione: string;
  dataPrevista: string;
  dataConcordata: string;
}

export const VOCE_VUOTA: VoceData = {
  codice: '', direzione: 'uscita', titolo: '', area: '', pacchetto: '', dataPrevista: '', dataConcordata: '',
  stato: '', note: '', tag: [], campi: {}, fasi: [],
};

/** Dati di una spedizione (consegna o ricezione). */
export interface SpedizioneData {
  data: string;
  direzione: Direzione;
  /** Destinatario (uscita) o mittente (ingresso), es. "CLI". */
  controparte: string;
  oggetto: string;
  /** Cartella della spedizione, relativa alla cartella del progetto. */
  cartella: string;
  note: string;
  /**
   * Risposta del cliente (commenti/approvazione) a documenti già consegnati: gli item puntano
   * alle voci in uscita e alla revisione commentata, con l'esito. Solo per le spedizioni in ingresso.
   */
  risposta?: boolean;
}

/** Documento (voce + revisione) contenuto in una spedizione. */
export interface SpedizioneItem {
  voceId: string;
  rev: string;
  files: FileRef[];
  /** Risposta del cliente: esito dell'approvazione (es. "RVC - Reviewed with Comments"). */
  esito?: string;
  /** Fase che questa consegna chiude (id della fase della voce); assente = la fase con la scadenza più vicina. */
  fase?: string;
}

/** Evento elementare del journal. */
export type CodexEvent =
  /** Crea la voce se non esiste, altrimenti ne modifica i campi indicati. */
  | { type: 'voce'; id: string; fields: Partial<VoceData> }
  | { type: 'voce-rimossa'; id: string }
  | { type: 'spedizione'; id: string; data: SpedizioneData; items: SpedizioneItem[]; allegati: FileRef[] }
  | { type: 'spedizione-modificata'; id: string; fields: Partial<SpedizioneData> }
  | { type: 'spedizione-rimossa'; id: string }
  /** Note o data di una revisione (anche una revisione registrata a mano, senza spedizione). */
  | { type: 'revisione'; voceId: string; rev: string; fields: { data?: string; note?: string } }
  /**
   * Annulla (annullata = true) o ripristina (false) tutte le modifiche di un file del journal, es. una spedizione
   * registrata per errore. Il file resta: vale l'ultimo annulla/ripristina, e lo storico mostra chi e quando.
   */
  | { type: 'annulla'; entryId: string; annullata: boolean }
  /** Abbina la consegna di una voce in una spedizione a una fase (fase "" = scelta automatica). */
  | { type: 'abbina-fase'; spedizioneId: string; voceId: string; fase: string };

/** Un file del journal: gruppo di eventi scritti insieme da un utente. */
export interface JournalEntry {
  id: string;
  at: string;
  user: string;
  /** Origine della modifica, es. "Import Excel LOD_cliente.xlsx". */
  descrizione?: string;
  events: CodexEvent[];
}

/* ---------------------------------------------------------------- stato ricostruito */

export type Puntualita = 'IN TEMPO' | 'IN RITARDO' | 'MANCANTE' | 'NON ANCORA DOVUTO' | '';

export interface Revisione {
  rev: string;
  /** Data della prima consegna/ricezione di questa revisione. */
  data: string;
  note: string;
  /** Tutti i file ricevuti/inviati per questa revisione, da tutte le spedizioni. */
  files: FileRef[];
  /**
   * File validi della revisione: quelli dell'ultima spedizione che la contiene
   * (un nuovo invio della stessa revisione sostituisce il precedente). Un documento
   * può avere più file dello stesso tipo (es. DOC33002-A_1.pdf e _2.pdf).
   */
  filesCorrenti: FileRef[];
  spedizioni: string[];
  /** Risposte del cliente a questa revisione, dalla più vecchia alla più recente. */
  risposte: Risposta[];
}

/** Risposta del cliente a una revisione: esito, data di ricezione dei commenti e file ricevuti. */
export interface Risposta {
  spedizioneId: string;
  data: string;
  esito: string;
  controparte: string;
  files: FileRef[];
}

export interface Storia {
  at: string;
  user: string;
  testo: string;
}

/** Fase con l'esito calcolato: consegna abbinata e puntualità. */
export interface FaseStato extends Fase {
  /** Concordata se presente, altrimenti prevista. */
  scadenza: string;
  /** Prima consegna abbinata a questa fase ("" se non ancora consegnata). */
  consegna: string;
  rev: string;
  spedizioneId: string;
  puntualita: Puntualita;
  giorniRitardo: number | null;
}

export interface Voce extends VoceData {
  id: string;
  revisioni: Revisione[];
  ultimaRev: string;
  /** Data reale: prima consegna (uscita) o ricezione (ingresso). */
  dataReale: string;
  dataUltimaRev: string;
  /** Data che fa fede: concordata se presente, altrimenti prevista; con più fasi, quella della prima fase ancora aperta. */
  scadenza: string;
  /** Fasi con l'esito, ordinate per scadenza (senza fasi: una sola, implicita, con id ""). */
  /** Fasi che valgono per le scadenze: quelle della voce o, se non ne ha, quelle dalle colonne data di fase (vuoto = una sola scadenza). */
  fasiEff: Fase[];
  /** Fasi ricavate dalle colonne data di fase (non modificabili come fasi: si cambiano nelle colonne). */
  fasiDaColonne: boolean;
  /** Scadenza della prossima fase ancora da consegnare ('' se non ce ne sono). */
  prossimaConsegna: string;
  fasiStato: FaseStato[];
  /** Fase che conta ora: la prima ancora aperta, altrimenti l'ultima ("" se la voce non ha fasi). */
  fase: string;
  /** Date prevista e concordata della fase che conta ora (senza fasi: quelle della voce). */
  previstaCorrente: string;
  concordataCorrente: string;
  puntualita: Puntualita;
  giorniRitardo: number | null;
  /** Esito e data dell'ultima risposta del cliente sull'ultima revisione (vuoti se non ancora commentata). */
  esito: string;
  dataEsito: string;
  storico: Storia[];
}

export interface Spedizione extends SpedizioneData {
  id: string;
  items: SpedizioneItem[];
  allegati: FileRef[];
  registrataDa: string;
  registrataIl: string;
  /** File del journal che l'ha registrata: serve per annullarla. */
  entryId: string;
  /** Registrazione annullata: la spedizione resta visibile (per ripristinarla) ma non conta più. */
  annullata?: { da: string; il: string };
}

/* ---------------------------------------------------------------- configurazione */

export interface NamingSegment { campo: string }

export interface NamingProfile {
  nome: string;
  modo: 'schema' | 'separatori' | 'regex';
  separatori: string;
  segmenti: NamingSegment[];
  /** Gruppi nominati: rev (obbligatorio), codice (facoltativo), gli altri diventano campi. */
  regex: string;
  /** Modo schema, es. "{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]". */
  schema?: string;
  /** Modo schema: campi esclusi dal codice del documento (rev e parte lo sono sempre). */
  fuoriCodice?: string[];
}

/** Associazione colonne Excel → campi Codex, ricordata per progetto. */
/** Chiavi: i campi di VoceData, "id" e "campi.<chiave>" per le colonne personalizzate. */
export type ExcelMapping = Partial<Record<string, string>>;

/** Colonna aggiunta dagli utenti: il valore sta in voce.campi[chiave]. */
export interface ColonnaPersonalizzata {
  /** Chiave interna (minuscole e cifre); se coincide con un campo della codifica, il valore scritto a mano prevale. */
  chiave: string;
  nome: string;
  tipo: 'testo' | 'data' | 'elenco';
  /** Solo per il tipo "elenco": valori proposti. */
  valori: string[];
  /** Solo per il tipo "data": la colonna è la scadenza di una fase di consegna (es. PRELIMINARY, FINAL). */
  fase?: boolean;
}

export interface ProjectConfig {
  version: 2;
  nome: string;
  /** Percorso di rete della cartella del progetto (es. \\server\Progetti\CLI\CLI-001). */
  percorsoRete: string;
  /** Stati del documento decisi da noi (es. Preliminary (PRE), Final (FIN)). */
  stati: string[];
  /** Esiti di revisione dati dal cliente nelle risposte (es. RV - Reviewed): distinti dallo stato. */
  esiti: string[];
  profili: NamingProfile[];
  esempi: string[];
  controparte: string;
  mappaturaExcel: ExcelMapping;
  colonne: ColonnaPersonalizzata[];
}

export function defaultConfig(nome: string): ProjectConfig {
  return {
    version: 2, nome, percorsoRete: '', controparte: '',
    stati: ['', 'N/A', 'Preliminary (PRE)', 'Advanced (ADV)', 'Final except hold (FEH)', 'Final (FIN)', 'As Built (ASB)'],
    esiti: ['RV - Reviewed', 'RVC - Reviewed with Comments'],
    profili: [], esempi: [], mappaturaExcel: {}, colonne: [],
  };
}
