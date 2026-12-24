# Gemeinsame Live-Gruppenansicht

Reguläre Loco-Night-Cup-Vierergruppen zeigen Tabelle und alle sechs Begegnungen in einer gemeinsamen 1536×1024-Grafik. Oben die Live-Tabelle, darunter drei Spieltagsspalten. Gruppenkanal, Ergebniskanal und öffentlicher Live-Spielplan verwenden denselben Renderer. Die bestehenden Ergebnisaktionen behalten ihre IDs und Berechtigungen. Sondercups und abweichende Gruppengrößen behalten ihre bisherigen Ansichten.

## Markierungen

Die Tabellenreihenfolge kommt unverändert aus `recalculateGroupStandings` und `rankGroupRows`.

- Grün: aktueller Direktplatz. Solange die eigene Gruppe nicht abgeschlossen ist, steht ausdrücklich „Zwischenstand“ dabei.
- Nach Abschluss der eigenen Gruppe sind Direktplätze als qualifiziert markiert.
- Gelb: möglicher Zusatzplatz über den Gruppenvergleich. Solange andere Gruppen offen sind, keine vorzeitige Zusage.
- Rot: aktuell außerhalb der Qualifikationsplätze. „Ausgeschieden“ steht erst nach Abschluss der eigenen Gruppe, sofern kein Zusatzplatz möglich ist, beziehungsweise nach dem endgültigen Vergleich dabei.
- Sobald alle Gruppen vollständig sind, stammen die endgültigen Markierungen direkt aus `qualifyTeams`, derselben Funktion wie für den K.O.-Baum. Auch 36/40 Teams mit drei garantierten Plätzen und Zusatzplätzen werden berücksichtigt. Bei Abschluss der letzten Gruppe werden alle Gruppenansichten aktualisiert.

Keine Veränderung der Qualifikationsregeln, Tabellenberechnung oder Ergebnismeldung. Nicht freigegebene und unbestätigte Spiele zeigen keine erfundenen Ergebnisse; automatische Nullwertungen sind ausdrücklich als Zeitwertung gekennzeichnet.

## Nachrichten und Aktualisierung

Die bisherige Spielplannachricht wird in die gemeinsame Ansicht umgewandelt und anschließend weiter editiert. Die separate alte Tabellennachricht wird erst nach erfolgreicher Aktualisierung entfernt, ausschließlich anhand der gespeicherten ID und Bot-Autorschaft. Ergebnisbuttons bleiben im Ergebniskanal erhalten. Im öffentlichen Live-Spielplan bleiben Nachrichten-ID sowie Titel/Footer zur Wiedererkennung erhalten; nur die Darstellung wechselt vom Text zum Bild. Bei Grafikfehlern bleibt ein lesbarer Text-Fallback.

Ein gemeinsamer begrenzter Rendercache spart doppelte Bildberechnung für dieselbe Gruppe in mehreren Kanälen. Geänderte Tabellenwerte, Spielstatus, Ergebnisse oder Qualifikationsmarkierungen erzeugen einen neuen Snapshot.

## Grafiktest

Admin-Panel → Tests → Gruppenzentrale testen. Sechs klar markierte Beispielbilder ausschließlich im vorhandenen Testkanal: offen, laufend, eigene Gruppe abgeschlossen, endgültige Qualifikation, 36er und 64er Format. Keine Änderungen am laufenden Cup. Vorlage: `assets/groups/loco-group-dashboard.jpg`. Gemessene Positionen: `config/group-dashboard-layout.json`.

Unveränderte Bilder im öffentlichen Live-Spielplan werden nicht erneut hochgeladen. Beim Wechsel in die K.O.-Phase erhalten bereits vorhandene Gruppenbilder noch ihre endgültige Qualifikationsmarkierung.
