# Gestione documentale leggera su cartella condivisa (Codex)

## Contesto
Serve tracciare l'emissione di documenti (PDF + nativo di formato vario) in più revisioni, salvati in cartelle esistenti su uno share di rete. Vincoli emersi:
- **Solo cartella condivisa**: nessun servizio sul server, **nessuna installazione sui PC**.
- Scala **piccola** (≤10 utenti, qualche migliaio di documenti), **nessun login** (basta un nome utente per lo storico).
- I file restano dove sono. L'app **non scansiona le cartelle**: l'elenco è statico e contiene solo i file che un utente **registra** esplicitamente.
- Browser: **Chrome**.
- Esiste una codifica dei nomi file, ma non per tutti i progetti → la codifica deve essere **configurabile per progetto**, con fallback manuale.
- Alcuni dati sono inseriti a mano (es. data caricamento, titolo, stato).
- Interfaccia dati anche via **Excel/CSV** (lettura e aggiornamento).

## Approccio consigliato
Una **web app statica** (HTML+JS, nessun backend) aperta con **Chrome** da un **indirizzo https**. Usa la *File System Access API*: al primo avvio l'utente clicca "Collega archivio" e seleziona la cartella radice dello share; il permesso viene ricordato (IndexedDB) e nelle sessioni successive basta un clic su "Consenti". Serve per: leggere i file registrati (anteprima, binder, export) e scrivere i dati dell'app — l'app **non** esplora le cartelle di sua iniziativa. Dal web arriva solo il codice; documenti e dati restano sullo share.

> **Esito fase 0 (2026-11-20, Chrome 158):** aperta da `file://` la selezione cartelle viene annullata subito (AbortError, nessuna finestra), quindi l'app **non** si può aprire con doppio clic dallo share. Da `http://localhost` tutti i passi funzionano su `\\server\Progetti`: collegamento, scrittura/lettura, percorso dei file trascinati, anteprima PDF. Nessuna policy Chrome blocca l'API.

**Hosting (da decidere con l'IT, non cambia il codice):** GitHub Pages (account aziendale) oppure un sito intranet https. Opzionale: app installabile da Chrome (PWA) per funzionare anche offline. In sviluppo si usa `localhost`.

### Struttura sullo share
```
\\server\archivio\
  _Codex\
    (l'app è servita da https: sullo share solo i dati)
    progetti\<PRJ>\
      config.json           ← profilo codifica, stati, campi, tag
      index.json            ← fotografia compatta dell'archivio
      journal\              ← un file per ogni modifica (append-only)
        20261120T101530_mrossi_a7f3.json
  Commessa A\...            ← cartelle esistenti, non toccate
```

### Multiutente senza server
Lettura: tutti in contemporanea. Scrittura: **ogni modifica crea un nuovo file nel journal** con nome univoco (timestamp + utente + casuale) → due utenti non sovrascrivono mai lo stesso file, nessun lock necessario per l'uso normale. Ogni client legge `index.json` + journal e ricostruisce lo stato (ultimo valore per campo vince, con storico completo di chi/quando). Periodicamente un client "compatta" il journal dentro `index.json` (protetto da un file `compact.lock` con scadenza). Le modifiche degli altri utenti si vedono con il pulsante "Aggiorna" (rilegge solo i dati dell'app, non le cartelle dei documenti).

### Modello dati
- **Documento** (codice) → più **Revisioni**.
- **Revisione**: codice, rev, titolo, data emissione, stato (configurabile: In lavorazione / Emesso / Approvato / Superato…), tag, note, data registrazione, utente, file associati.
- **File**: **percorso sul server** (relativo alla radice dello share, mostrato anche per intero come `\\server\archivio\...`; è il riferimento usato per aprire l'anteprima), estensione, dimensione, data modifica al momento della registrazione. File con **stesso nome base ed estensione diversa** (`X_R02.pdf`, `X_R02.dwg`, `X_R02.ifc`) → stessa revisione: PDF + nativi.
- Campi aggiuntivi per progetto definibili in `config.json`.

### Codifica configurabile
Procedura "Configura codifica" per progetto:
1. si incollano/trascinano alcuni nomi file di esempio;
2. si sceglie il separatore e si assegna un significato a ogni segmento (Commessa, Disciplina, Tipo, Progressivo, Revisione, ignora…), oppure si scrive direttamente un pattern (modalità avanzata);
3. anteprima live: tabella che mostra come ogni esempio viene interpretato, evidenziando quelli che non corrispondono.
Più profili per progetto ammessi. Se un file registrato non corrisponde, codice/rev si compilano a mano nella scheda di registrazione (o restano in **"Da classificare"** per completarli dopo, anche in blocco o da Excel).

### Registrazione dei file (nessuna scansione automatica)
L'elenco cambia solo quando un utente registra dei file:
1. trascina i file da Esplora risorse nell'app (o usa "Registra file…");
2. l'app ricava il percorso sul server risolvendo il file rispetto alla cartella radice a cui ha accesso. La radice si sceglie al livello più alto dello share (quello che contiene tutte le commesse), così qualunque documento sul server è coperto. Solo i file trascinati da cartelle locali (Desktop, Download…) non hanno un percorso sul server: l'app avvisa e offre di copiarli in una cartella dello share scelta dall'utente;
3. scheda di registrazione con i dati già precompilati dalla codifica (codice, rev…) + campi manuali (titolo, stato, data emissione, data registrazione = oggi modificabile, tag), anche per più file insieme;
4. conferma → scritto nel journal.
All'apertura dell'anteprima, se il file non esiste più nel percorso registrato, l'app lo segnala ("file non trovato") senza modificare l'elenco.

### Interfaccia
- **Tabella** stile foglio: filtri per colonna, ricerca libera, ordinamento, scelta colonne, toggle "solo ultima revisione", raggruppamento per disciplina/stato.
- **Anteprima PDF** nel pannello laterale col visualizzatore nativo di Chrome (istantaneo), letto dal percorso registrato; per i nativi: copia del percorso / download (il browser non può lanciare direttamente l'applicazione del nativo).
- **Selezione multipla** → aggiungi/rimuovi tag, cambia stato, imposta data emissione.
- **Binder**: unisce i PDF selezionati nell'ordine scelto, con copertina ed elenco elaborati generati e segnalibri per documento.
- **Esporta**: lista (xlsx/csv), file selezionati copiati in una cartella o in uno zip (opzione PDF+nativi / solo PDF).
- **Storico** per documento: tutte le revisioni e tutte le modifiche (chi, quando, cosa).

### Interfaccia Excel/CSV
- **Esporta** xlsx con colonna `ID` (protetta), colonne modificabili (titolo, stato, data emissione, tag, note…) e colonne informative (percorso, file).
- **Importa** xlsx/csv: l'app confronta con lo stato attuale e mostra un'**anteprima delle differenze** (celle cambiate evidenziate, righe non riconosciute segnalate) → "Applica" scrive le modifiche nel journal. Righe senza ID abbinate per codice+rev.

## Tecnologia
- Sviluppo con Vite + TypeScript, build in **un unico file HTML** (`vite-plugin-singlefile`), pubblicabile su qualunque hosting statico https.
- Librerie incluse nel file: **Tabulator** (tabella/filtri), **SheetJS** (xlsx/csv), **pdf-lib** (binder, copertina, segnalibri), **JSZip** (export zip). Anteprima PDF col viewer integrato del browser.

## Fasi
0. ✅ **Test di fattibilità — superato da localhost (vedi esito sopra)** — pagina minima da aprire da file:// in Chrome su un PC aziendale: seleziona lo share (percorso UNC o unità mappata), legge/scrive un file, permesso ricordato dopo riavvio di Chrome, trascinamento da Esplora risorse con risoluzione del percorso relativo alla radice, anteprima PDF. Verifica che nessuna policy IT blocchi l'API. Esito negativo → ripiego .exe portabile.
1. ✅ Configurazione progetto, codifica con anteprima, registrazione file (trascinamento + scheda), tabella, anteprima PDF. (Journal multiutente già incluso; manca la compattazione.)
2. Journal multiutente, modifiche, stati, tag, selezione multipla, storico, "Da classificare".
3. Import/export Excel con anteprima differenze.
4. Binder ed export file/zip.
5. Rifiniture (copia file da fuori share, controllo "file non trovato", stampa elenco).

## Verifica
- Test unitari su: parser codifica (esempi conformi e non), ricostruzione stato da index+journal (modifiche concorrenti sullo stesso campo), compattazione, diff dell'import Excel.
- Test su cartella di prova con struttura realistica (PDF + DWG/DOCX/IFC, più revisioni, file non codificati).
- Prova multiutente reale: 2-3 PC aprono Codex dallo stesso indirizzo e collegano lo stesso share, modificano in contemporanea, verificano che nessuna modifica vada persa e che compaia sugli altri PC.
- Binder: aprire il PDF risultante e controllare ordine pagine, copertina, segnalibri.
- Round-trip Excel: esporta → modifica in Excel → importa → anteprima corretta → valori applicati.

---

## Revisione 2026-12-02: LOD, spedizioni, registro per progetto

Il modello è cambiato rispetto alla fase 1:
- **Un registro per progetto**, salvato nella cartella del progetto (`<progetto>\_Codex`). Codex accede solo alla cartella del progetto aperto; i progetti recenti vengono ricordati dal browser.
- **Voce LOD** (codice, direzione uscita/ingresso, titolo, area, pacchetto, data prevista/concordata, stato manuale, note, tag). Contiene le **revisioni** (data, note, file) e lo **storico** delle modifiche.
- **Spedizione**: una cartella `AAAAMMGG_CONTROPARTE_Oggetto` con i documenti (codice+revisione dai nomi file) e gli allegati (zip, msg). La prima spedizione di una voce ne fissa la data reale; la puntualità (in tempo / in ritardo / mancante / non ancora dovuto) si calcola rispetto alla data concordata o, in sua assenza, a quella prevista.
- **Excel**: import iniziale da qualsiasi foglio con mappatura delle colonne e anteprima delle differenze; poi modifiche dal sito o tramite export Codex → modifica → reimport (abbinamento per ID).

Prova sugli esempi reali (script locale `local/prova-esempi.ts`, non nel repository): 136 voci in uscita + 67 in ingresso dalla LOD del cliente; 5 spedizioni registrate.

Prossimi passi possibili: binder PDF ed export zip dei file selezionati; prefisso codice nell'import (il controller interno usa `50.00F01`, la LOD del cliente `DOC50.00F01`); voci con più scadenze (preliminare/finale); compattazione del journal; pubblicazione su hosting https.
