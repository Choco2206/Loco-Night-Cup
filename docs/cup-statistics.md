# Statistiken je abgeschlossenem Loco Night Cup

Ab Cup-Datum 24.12.2026 erscheinen acht Grafiken nach erfolgreicher TOTT-Veröffentlichung im Kanal 1585776143070531604. Cup-Nummer ist dieselbe reservierte Nummer wie beim TOTT, Datum das offizielle Cup-Datum (auch bei Beginn nach Mitternacht). Kein All-Time-Ranking. Sonderveranstaltungen bleiben ausgenommen.

## Berechnung

- Top 4: offizielle Platzierungen aus Finale und Spiel um Platz 3. Kein erfundener fünfter Platz.
- Team-Bilanz: bestätigte Cup-Ergebnisse inklusive automatischer Wertungen und gespielter Admin-Korrekturen.
- Gespielte Begegnungen, Tore gesamt und höchster Sieg: nur gespielte Partien, keine automatischen Nullwertungen oder administrativen Nichtantrittswertungen.
- Torjäger/Vorlagen: Summe der Tore/Vorlagen; bei Gleichstand Schnitt pro erfasstem Einsatz, dann Durchschnittsnote, dann stabile Spieler-/Team-ID.
- Torhüter/Abwehr/Mittelfeld/Sturm: ungerundete Durchschnittsnote, mindestens zwei echte erfasste Einsätze auf dieser Position. Bei Gleichstand mehr Positionseinsätze, dann Paraden/Zweikämpfe/Vorlagen/Tore, danach stabile ID. Kennzahlen auf Positionskarten stammen ausschließlich von Einsätzen auf dieser Position.
- Zweikämpfer: gewonnene Zweikämpfe insgesamt, bei Gleichstand Erfolgsquote, Durchschnittsnote und stabile ID. Quote = Summe gewonnen / Summe Versuche, keine Mittelung einzelner Prozentwerte.
- Spielerwerte stammen ausschließlich aus zugeordneten EA-Berichten des jeweiligen Cups. Ein Bericht zählt nicht doppelt, auch beim Abruf über beide Clubs. Ein bereits im Ergebnis ausgewählter Bericht darf nicht ersetzt werden.
- Fehlende Felder/Quote ohne Versuche: Gedankenstrich. Alte TOTT-Zeilen ohne Verfügbarkeitsinformation behandeln unklare Nullen vorsichtig als fehlend. Neue Erfassung speichert explizite Verfügbarkeitsflags, ohne die bestehende TOTT-Punkteberechnung zu ändern.
- Jede Grafik nennt die Datenabdeckung: Begegnungen mit Spielerwerten beider Teams / gespielte Begegnungen. Es werden keine fehlenden Werte hochgerechnet.

## Versand und Wiederaufnahme

Die Serie verwendet einen gespeicherten Snapshot. Erfolgreich versandte Grafiknachrichten werden einzeln gespeichert. Bei Fehlern werden nur fehlende Grafiken wiederholt; laufende Veröffentlichungen sind gesperrt. Discord-Nonce und eigene Nachrichtenmarker helfen beim Wiederanlauf nach einem Absturz zwischen Versand und Speicherung. Neustarts und Wiederholungen prüfen den Cup-Zyklus. Ein Scan alle zwei Minuten nimmt unvollständige Serien wieder auf. Vor dem Startdatum abgeschlossene Cups werden nicht nachträglich automatisch veröffentlicht.

## Test

Admin-Panel → Tests → Cup-Statistiken testen. Beispieldaten oder gespeicherte Cup-Daten wählen. Ausgabe nur im vorhandenen Testkanal 1525035287971889173, klar als Test/Vorschau gekennzeichnet. Keine Änderung von Cup-Ergebnissen, TOTT-Werten oder Cup-Nummern. Ohne echte EA-Zeilen wird die aktuelle Vorschau abgelehnt; Beispieldaten funktionieren bereits vor dem Cup.

Die acht Vorlagen liegen unter assets/statistics/, die gemessenen Positionen in config/cup-statistics-layout.json. Der Renderer setzt Namen, lokale Wappen, Werte, Nummer und Datum dynamisch ein. Fehlende Wappen werden durch Vereinsinitialen ersetzt.
