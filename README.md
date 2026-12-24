# Loco-Night-Cup
<!-- Admin-Panel Redeploy -->

## Gruppenphase und K.O.-Zuordnung

Das normale 20er-Format spielt in fünf Vierergruppen. Platz 1 bis 3 jeder Gruppe
und der beste Gruppenvierte erreichen das Achtelfinale. Der Gruppenvergleich
nutzt Punkte, Tordifferenz, erzielte Tore, Gegentore und bei vollständigem
Gleichstand den bestehenden deterministischen Losentscheid. Die Formate 14 und
18 bleiben Ligaphasen mit vier Spieltagen und acht Viertelfinalisten.

Neue K.O.-Bäume werden deterministisch nach Setzplätzen zugeordnet. Pro Paarung
trifft ein Team aus der oberen auf eines aus der unteren Hälfte der Setzliste.
Gruppengegner werden nach Möglichkeit auf unterschiedliche Zweige verteilt,
sodass sie weder im ersten noch im zweiten K.O.-Spiel aufeinandertreffen können.
Beim 20er-Format sind Wiederholungen damit frühestens im Halbfinale möglich.
Ist der Schutz über zwei Runden rechnerisch unmöglich (z.B. 8er-/12er-Format),
wird zumindest eine Wiederholung im ersten K.O.-Spiel vermieden, soweit möglich.
Bestehende K.O.-Bäume und bereits ausgeloste 20er-Ligaphasen werden nicht neu
gezogen; die Gruppenregel gilt für neue 20er-Auslosungen.

## Loco Power Ranking

Das Power Ranking wertet jede Kalenderwoche von Montag 00:00 Uhr bis zum Abschluss des letzten Sonntags-Cups in der Zeitzone `Europe/Berlin`. Die aktuelle Rangliste wird nach jedem vollständig abgeschlossenen Cup aktualisiert. Historische Wochen und Turnierergebnisse liegen unabhängig von den täglich zurückgesetzten Eventdateien in `data/power-ranking.json`.

### Discord-Konfiguration

Die vorhandenen Kanäle werden nicht erstellt oder gelöscht:

- Ranking: `1534485406488203324`
- Champion der Woche: `1534485575543816305`
- dokumentierte Kategorie: `1534485070428115016`

Die IDs stehen in `config/settings.seed.json` unter `channels.powerRankingChannelId`, `channels.powerRankingChampionChannelId` und `categories.powerRankingCategoryId`. Optional überschreiben `POWER_RANKING_CHANNEL_ID` und `POWER_RANKING_CHAMPION_CHANNEL_ID` die beiden Kanalwerte zur Laufzeit.

### Punkte pro Cup

- Gruppen- oder Ligaphasen-Aus: 1
- Achtelfinal-Aus: 2
- Viertelfinal-Aus: 3
- Halbfinal-Aus oder Platz 4: 5
- Platz 3: 6
- Platz 2: 8
- Turniersieg: 10

Es wird genau ein finaler Wert pro echtem Teilnehmer gespeichert. Freilose werden nicht gewertet. Die persistente Struktur `tournamentResults[tournamentId].results[teamId]` erzwingt die fachliche Eindeutigkeit von Turnier und Team auch nach Neustarts.

### Wochenabschluss und Wiederherstellung

Der Sonntags-Cup finalisiert seine Woche erst nach bestätigt abgeschlossenem Finale und Spiel um Platz 3. Läuft der Cup über Mitternacht, bleibt er durch sein Eventdatum in der Sonntagswoche. Für ausgefallene oder abgesagte Sonntags-Cups prüft der Reconcile-Dienst ab Montag 07:00 Uhr, dass kein Sonntags-Cup mehr läuft, und finalisiert erst dann. Fehlgeschlagene Discord- und Champion-Posts werden beim nächsten Reconcile erneut versucht; gespeicherte Wertungen werden dabei nicht zurückgerollt.

Die Champion-Grafik verwendet `assets/power-ranking/power-ranking-champion.png` als feste Hintergrundvorlage und setzt Logo, Teamname, Punkte, Siege, Finalteilnahmen, Cups sowie Kalenderwoche dynamisch ein. Fehlt ein Teamlogo, zeichnet der Renderer einen neutralen Diamant-Platzhalter.

### Manuelle Neuberechnung

Der interne Service `rebuildPowerRankingForTournament(tournamentId, { client, event })` in `src/domain/power-ranking/power-ranking-service.js` ersetzt ausschließlich die Wertung dieses Turniers. Für eine bereits finalisierte Vorwoche wird eine deutliche Admin-Warnung protokolliert und niemals automatisch ein zweiter Champion-Beitrag veröffentlicht.

### Storage-Migration

Beim Start legt `initializeStorage()` fehlende Power-Ranking-Daten und Message-Referenzen an. Das Format wird durch `src/validation/power-ranking.schema.js` validiert. Der tägliche Cup-Reset verändert `data/power-ranking.json` nicht.


## EA-Abfragen über Python

Teamregistrierung, Änderungen der EA-Clubverknüpfung, Admin-EA-Tests und TOTT-Abrufe nutzen denselben EA-Client. Dieser ruft EA direkt über `ea_transport.py` mit Python-urllib ab. Das Dockerfile installiert Python im bestehenden Bot-Dienst. Ein neuer Railway-Dienst, IPRoyal oder EA Connect ist für diesen Abruf nicht erforderlich; alte Proxy- und Connect-Variablen werden nicht verwendet und nicht an Python übergeben.

Beim Start prüft der Bot Python, bevor er sich bei Discord anmeldet. Die bestehende Warteschlange, Begrenzung gleichzeitiger Abrufe, Cache, TOTT-Diagnosen und Pausen nach HTTP 403/429 bleiben aktiv. EA liefert maximal zehn aktuelle Spiele pro Abruf. Timeouts oder ungültige Antworten sind Fehler und keine leeren Historien.

Die Spielzuordnung prüft weiterhin Club-IDs, Zeitfenster, Ergebnis und bereits verwendete Match-IDs. Eine erfolgreiche Verbindung korrigiert keine veralteten Clubverknüpfungen. Bestehende Teams und Wertungen bleiben auf dem vorhandenen `/app/data`-Volume.

Prüfung: `npm run test:ea`, `npm run lint`, `python3 -m unittest discover -s test -p '*_transport_test.py'`. Der Railway-Test prüft die Suche nach Loco Squad und Rote Teufel eC, rohe Spielerstatistiken sowie die TOTT-Verarbeitung ohne echte Ergebnisänderung.


### EA-Ergebnisse melden

Der Button **EA-Ergebnis abrufen** zeigt die eigenen Begegnungen nach Spieltag, auch vor der Freigabe und nach einer automatischen 0:0-Wertung. Nach Auswahl der Begegnung startet automatisch die Suche über den bestehenden direkten Python-Transport. Nur nach einem erfolglosen, technisch fehlgeschlagenen oder uneindeutigen Abruf wird die manuelle Meldung als Alternative angeboten. Eine EA-Vorschau wird erst mit „Ergebnis übernehmen“ an den Gegner geschickt. Der gegnerische VM oder Co-VM muss ausdrücklich bestätigen; dieser neue Ablauf übernimmt Ergebnisse nicht nach einem Zwei-Minuten-Timer. Beide Teams erhalten danach dieselbe aktualisierte Statusnachricht.

Die automatische Zeitwertung greift nach 30 Minuten ab Freigabe. Bereits laufende kürzere Fristen werden auf mindestens diese Dauer verlängert. Am letzten Gruppenspieltag (regulär Spieltag 3) gibt es keine automatische 0:0-Wertung; die K.O.-Phase wartet auf bestätigte Ergebnisse. Eine vorgeschlagene Korrektur verändert diese Wertung erst bei Bestätigung. Nach Erstellung der K.O.-Phase sind Korrekturen automatischer Gruppenergebnisse nur über Admins möglich. Regulär bestätigte Ergebnisse und Admin-Entscheidungen können Teams nicht überschreiben. Meldungen und Bestätigungszuordnungen sind im Event gespeichert und überstehen einen Neustart.

EA-Berichte werden anhand beider Club-IDs und des Begegnungszeitraums zugeordnet. Bei nur einer Club-Verknüpfung muss zusätzlich der Gegnername exakt zugeordnet werden können. Mehrdeutige Berichte, DNF und K.O.-Unentschieden werden zur manuellen Meldung verwiesen. Ein leerer Abruf erzeugt kein Ergebnis. Pro Club liefert EA nur die letzten zehn Freundschaftsspiele. Für bestätigte EA-Ergebnisse bleiben Match-ID und ursprünglicher EA-Zeitpunkt für die TOTT-Erfassung fest; fremde Spielberichte dürfen nicht als Ersatz verwendet werden. Die bestehende Punkte-, Ranking- und Hall-of-Fame-Verarbeitung bleibt am bestätigten Ergebnis angeschlossen.

Prüfungen: `npm run test:results`, `npm run test:ea`, `PYTHONPATH=. python3 test/ea_python_transport_test.py`, `npm run lint`.


### Regulärer Night Cup bis 64 Teams

Normale Night Cups unterstützen 8 bis 64 Teams in vollständigen Vierergruppen. Im Check-in öffnen sich bei 30 Zusagen 36 Anzeigeplätze, bei 34 dann 40 und anschließend bei 38/42/46/50/54/58 Zusagen jeweils 44/48/52/56/60/64 Plätze. Der tatsächliche Teilnehmerkreis wird weiterhin erst beim Format-Lock auf das größte vollständig besetzte Format abgerundet. Beispiel: 34 Zusagen öffnen 40 sichtbare Anmeldeplätze, ergeben bei unverändertem Stand aber einen 32er-Cup plus zwei Wartelistenteams. Es werden keine zusätzlichen Freilose erzeugt. Nach dem Lock ändern spätere Anmeldungen weder Größe noch Teilnehmerkreis.

| Format | Gruppen | Qualifikation für 32 KO-Plätze |
| --- | --- | --- |
| 36 | 9 | Top 3 jeder Gruppe + fünf beste Vierte |
| 40 | 10 | Top 3 jeder Gruppe + zwei beste Vierte |
| 44 | 11 | Top 2 + zehn beste Dritte |
| 48 | 12 | Top 2 + acht beste Dritte |
| 52 | 13 | Top 2 + sechs beste Dritte |
| 56 | 14 | Top 2 + vier beste Dritte |
| 60 | 15 | Top 2 + zwei beste Dritte |
| 64 | 16 | Top 2 |

Der 32er-Cup behält 16 Qualifizierte. Ab einem tatsächlich gelockten 36er-Format beginnt die KO-Phase im Sechzehntelfinale. Gruppenrollen, Gruppenkanäle und Live-Spielplan unterstützen A bis P. Die normale Loco-KO-Grafik hat zusätzliche Ansichten für 32 Qualifizierte und 16 Erstrundenpartien. Die Hall of Fame erhält auch für diesen KO-Baum einen vollständigen 32-Team-Road-to-Glory-Verlauf. Die Check-in-Liste wird bei Bedarf auf mehrere Embeds aufgeteilt; zusätzliche Wartelistenteams oberhalb der Anzeige werden begrenzt mit Restanzahl angezeigt. Sondercups behalten ihre eigenen Formate.

Beim Start werden bestehende Formatlisten, Qualifikationsregeln und fehlende Gruppen-IDs auf den neuen Stand migriert. Bereits gelockte Teilnehmerfelder werden dadurch nicht neu ausgelost. Prüfung: `npm run test:formats`. Der bestehende Test `live-schedule-cleanup.test.js` scheitert unabhängig von dieser Änderung bereits auf der vorherigen Produktionsrevision an seiner Quelltext-Assertion zum Event-Cleanup; die Cleanup-Implementierung wurde hier nicht geändert.

Die neuen 32er-KO-Ansichten verwenden eigene FC27-Vorlagen im bisherigen rot-blauen Loco-Stadionstil (Wolf, Vereinswappen, metallische Rahmen). Namen, Logos und bestätigte Ergebnisse werden weiterhin zur Laufzeit in exakt positionierte Felder gezeichnet. Die bisherigen Vorlagen für 4/8/16 Qualifizierte und spätere KO-Runden bleiben unverändert.
