# Codex

Registro dei documenti di progetto: lista documenti (LOD) in uscita e in ingresso, revisioni, spedizioni e storico delle modifiche.

È una web app statica: gira in Chrome e legge/scrive direttamente nella cartella del progetto sul server tramite la File System Access API. Non c'è un server applicativo e sui PC non si installa nulla. Va aperta da un indirizzo **http(s)**: da `file://` Chrome blocca l'accesso alle cartelle.

## Come si usa

1. **Apri la cartella del progetto** (es. `\server\Progetti\CLI\CLI-001`). Codex vede solo quella cartella. La prima volta crea il registro in una cartella `_Codex`: in cima alla cartella del progetto o in una sua sottocartella a scelta (es. `00 Project Management\_Codex`). Codex lo ritrova da solo fino a due livelli di sottocartelle; i percorsi dei documenti restano sempre relativi alla cartella del progetto. Per spostare un registro esistente basta spostare la cartella `_Codex` con Esplora risorse, a Codex chiuso su tutti i PC.
2. **Importa la LOD da Excel**, da qualsiasi file (SMDL del cliente, controller interno…). Codex propone l'abbinamento delle colonne e mostra le differenze prima di applicarle. **Fasi di consegna**: un documento da consegnare più volte (es. *preliminary* il 15/12, *final* il 30/03) ha nel file più righe con lo stesso codice; Codex le unisce in un'unica voce con una fase per riga, ognuna con le sue date (la fase si legge dalla colonna *Fase*, se c'è, o dal titolo: PRELIMINARY, ADVANCED, FINAL…). Prossime consegne, scaduti e calendario contano ogni fase ancora aperta; in tabella *Prevista*, *Concordata* e *Fase* mostrano la fase che conta ora. Registrando una spedizione si sceglie quale fase chiude (proposta: quella con la scadenza più vicina alla data, così il nuovo invio di una preliminary dopo i commenti non chiude la final); nella scheda del documento si vedono le fasi con l'esito, si correggono gli abbinamenti e si aggiungono o tolgono fasi. *Esporta Excel* scrive una riga per fase, con lo stesso ID. Se le date delle fasi sono invece in **colonne affiancate** (es. *PRELIMINARY*, *ADVANCED*, *FINAL*, aggiunte come colonne data), basta spuntare **fase di consegna** su quelle colonne nelle *Impostazioni*: ogni colonna compilata diventa una fase con quella scadenza, e per quei documenti la data prevista non conta più. La colonna **Prossima consegna** mostra la scadenza della prossima fase ancora da consegnare.
3. **Registra le spedizioni**: scegli o trascina la cartella di una consegna (es. `20261113_CLI_Oggetto`). Data, destinatario e oggetto vengono presi dal nome; i documenti dai nomi file, secondo la codifica del progetto.

   **Risposte del cliente**: il pacchetto di commenti del cliente (es. `20261211_CLI-COMMENTS`, con una cartella per documento, il PDF timbrato, gli eventuali allegati e il report della trasmissione) si registra allo stesso modo, come *Risposta del cliente*. Codex abbina i file ai documenti consegnati dal codice nel nome della cartella o del file, legge revisione ed esito (es. `RVC - Reviewed with Comments`) dal report Word o Excel, se c'è, e li collega alla revisione commentata con la data di ricezione dei commenti: la Rev A ha il suo esito, la Rev B può non averlo ancora. L'esito del cliente (es. `RV`, `RVC`) è distinto dallo **stato** del documento, deciso da noi (es. `Preliminary (PRE)`, `Final (FIN)`): entrambi gli elenchi si configurano nelle *Impostazioni*. In tabella le colonne *Stato*, *Esito* e *Data esito*; nella scheda Informazioni stato ed esito in alto e i commenti sotto ogni revisione.

   **Annullare una registrazione**: dopo ogni salvataggio il messaggio in basso ha il pulsante *Annulla*; `Ctrl+Z` (fuori dai campi di testo) annulla, dopo conferma, l'ultima registrazione fatta in questa sessione. Una spedizione o risposta registrata in qualunque momento si annulla con *Annulla registrazione* nella sua scheda. Non si cancella nulla: la registrazione resta nell'elenco, barrata, non conta più per date, revisioni ed esiti, e si può *Ripristinare*. Le voci create solo da quella registrazione vengono nascoste; nello storico delle voci resta chi ha annullato e quando. I documenti nelle cartelle non vengono mai toccati.
4. **Modifica** i dati dal sito (scheda *Informazioni* del pannello a destra, accanto ad *Anteprima* che si apre per prima; oppure *Modifica…* su più voci selezionate), oppure con *Esporta Excel* → modifica → *Importa Excel* (le righe vengono abbinate tramite la colonna ID).
5. **Esporta i documenti** delle voci selezionate in ultima revisione: *zip* (PDF + nativi o solo PDF, con elenco Excel) oppure *binder PDF* (indice con numeri di pagina e segnalibri), nell'ordine della tabella.

**Codifica dei nomi file** (Impostazioni): si descrive il nome con uno schema, ad esempio `{commessa}_{progetto:3}{gruppo:2}{disegno:3}-{rev}[_{parte}]` per `69042_STA50011-A`. `{nome}` è un campo di lunghezza variabile, `{nome:3}` un campo di 3 caratteri, `[ … ]` una parte facoltativa; il resto è testo fisso. Lo schema si può anche costruire da un nome di esempio, cliccando tra i caratteri per dividerlo nei campi. Si sceglie quali campi formano il codice del documento (es. senza la commessa). Per i casi particolari restano i segmenti a separatori e l'espressione regolare.

**Colonne**: ogni campo della codifica (es. commessa, progetto, gruppo, disegno) ha una sua colonna, filtrabile come le altre; i valori vengono dai nomi dei file registrati o, per le voci non ancora spedite, dal codice. Con *Colonne…* si scelgono le colonne da mostrare; trascinando l'intestazione si cambia l'ordine, trascinandone il bordo la larghezza. Le scelte restano nel browser di ciascun utente, per progetto.

**Colonne aggiunte**: da *Colonne…* → *Nuova colonna* si aggiunge al volo una colonna di testo, data o elenco di valori (es. Responsabile, Fase), per tutti gli utenti del progetto; in *Impostazioni* si rinomina o si elimina. I valori si inseriscono nella scheda della voce, con *Modifica…* su più voci o da Excel (colonna con lo stesso nome), e ogni cambio finisce nello storico. Una colonna con lo stesso nome di un campo della codifica permette di correggerne il valore a mano.

**Colori**: l'icona a tavolozza accanto alla freccia di ordinamento di ogni colonna colora le righe in base ai valori di quella colonna, con colori casuali (*Rimescola* per cambiarli) o in ordine, dal primo all'ultimo valore (blu → rosso, utile per date e numeri). Lo stesso menu mostra la legenda e toglie i colori; la scelta resta nel browser di ciascun utente, per progetto.

**Prossime consegne**: nella barra degli strumenti uno slider sceglie quanti giorni guardare avanti (0 = spento); l'indicatore mostra quanti documenti della scheda aperta vanno consegnati (o ricevuti) da oggi entro quei giorni, in base alla data concordata o, se manca, alla prevista, e li evidenzia nella tabella con una barra dorata. Le voci già scadute e non ancora consegnate/ricevute hanno il testo rosso, sono contate a parte («N scaduti») e restano visibili anche cliccando il numero, che mostra solo le prossime e le scadute; cliccando «N scaduti» si vedono solo le scadute. L'icona 📅 apre un calendario con il numero di documenti da fare per ogni giorno (rossi gli scaduti, gialli quelli nei giorni scelti); cliccando un giorno si vedono solo quelli, e l'etichetta con la data accanto all'icona toglie il filtro.

Un documento può avere più file (es. `DOC33002-A_1.pdf` e `_2.pdf`): restano nella stessa voce e revisione e vengono esportati tutti, in ordine di nome. Se la stessa revisione viene inviata di nuovo, valgono i file dell'ultimo invio; quelli precedenti restano consultabili nella scheda.

Ogni modifica è un nuovo file in `_Codex\journal`: niente viene sovrascritto, più utenti possono lavorare insieme, e lo storico di ogni voce si ricostruisce da lì. I documenti vengono solo letti.

## Sviluppo

| Comando | Cosa fa |
|---|---|
| `npm install` | installa le dipendenze (solo sul PC di sviluppo) |
| `npm run dev` | avvia l'app su http://localhost:5173. Con `?dev` apre direttamente la cartella locale `progetto-prova` (se presente), senza la finestra di scelta della cartella |
| `npm test` | test unitari |
| `npm run build` | crea `dist/index.html`, un unico file da pubblicare su un hosting statico https |

SheetJS (`xlsx`) non è sul registro npm: il pacchetto ufficiale è in `vendor/`, con l'impronta verificata nel `package-lock.json`, così installazione e pubblicazione non dipendono da `cdn.sheetjs.com`.

Il codice principale è in `src/state.ts` (ricostruzione dal journal, puntualità), `src/shipment.ts` (cartelle di spedizione) ed `src/excel.ts` (import/export).

I dati di progetto (documenti, LOD, cartelle `_Codex`) non vanno mai nel repository: `.gitignore` esclude gli esempi, `progetto-prova/` e la cartella `local/` con script e test sui file reali.

## Sicurezza

- I file del registro (`_Codex`) e gli Excel importati sono trattati come dati non fidati: si accettano solo i campi previsti, e nell'interfaccia vengono sempre mostrati come testo.
- Codex chiede la **sola lettura** sulla cartella del progetto e la scrittura solo su `_Codex` (la prima volta che si salva). Con il registro in una sottocartella, anche la creazione chiede la scrittura solo su quella sottocartella.
- La build pubblicata ha una Content-Security-Policy che ammette solo il proprio script e blocca qualsiasi connessione verso l'esterno.
- «Apri con app» copia il percorso solo se il percorso di rete del progetto è un UNC (`\\server\…`) o una lettera di unità.
- Pubblicare Codex su un **indirizzo dedicato**: su indirizzi condivisi (es. `utente.github.io`) altri siti dello stesso indirizzo potrebbero accedere alle cartelle autorizzate. Codex mostra un avviso in quel caso.
- Lo storico non è autenticato (nessun server): chi ha scrittura su `_Codex` può alterarlo. Limitare con i permessi di Windows; Codex segnala i file del registro incoerenti.
