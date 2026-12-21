# Changelog

## 0.6.3

- Offer the extra controls on every eISCP receiver, not only the TX-NR6050. On other models each control is added once the receiver reports a value for it, and the integration remembers which controls the receiver has, so their entities stay in place while it is in standby. The TX-NR6050 still gets all of its controls up front.
- Add a temporary center level control (−12 to +12 dB in 0.5 dB steps) for receivers that report it.
- Make the temporary subwoofer level available on other models when the receiver reports it.
- Diagnostics list the controls the receiver has reported.

Thanks to [@nickwilkie](https://github.com/nickwilkie) for [PR #1](https://github.com/Benni1123/home-assistant-onkyo-receiver-plus/pull/1) and hardware testing on the TX-RZ830.

## 0.6.2

- Optionally move the Material You power button to the top-right corner as a red button. It stays there in the compact standby view; the action-row placement remains the default.
- Choose between a slider and compact minus/plus controls for numeric tiles in the visual editor. The compact layout shows the label, value, and controls on one line and uses the entity's configured step.

## 0.6.1

- Choose which remote buttons repeat when held and set the interval from 0.2 to 3 seconds (default: 0.5 seconds).
- Add optional entity groups above or below the player or remote. Display them as native rows, tiles, or status chips, with per-entity display names and optional visibility based on the receiver state. Tiles can pair a control with a secondary reading, such as a subwoofer switch and its power sensor.
- Configure section dividers, the remote heading, and the Material You player's history, settings, and menu buttons independently.
- Use Home Assistant dropdowns for button and input-icon selection in the visual editor. Match the card background to the active Home Assistant theme.

## 0.6.0 — since 0.5.10

### Dashboard card and inputs

- Add the **Onkyo Receiver Plus** card to Home Assistant's card picker. It ships with the integration and offers a standard HA player or a built-in Material You player, with combined, player-only, and remote-only layouts.
- Configure Main and Zone 2 buttons, their order, spacers, columns, and touch target size in the visual editor. The player can show or hide the room and device names independently. Input icons have automatic defaults and optional per-input overrides.
- Add compact, theme-aware controls, press feedback, directional hold-to-repeat, and explanations for unavailable commands. The **Tonmodus** button stays compact and shows the full current listening-mode name in the picker. In the combined layout, the extra controls are hidden while the player is off.
- Add drag-and-drop input ordering in the integration options. Automatic order uses the receiver's HDMI assignments (HDMI 1, HDMI 2, and so on), followed by the other inputs. Custom order is shared by Home Assistant and the Onkyo card and stays intact when inputs are renamed.

### NET services, TuneIn, and playback history

- Add a configurable services menu with direct AVR shortcuts for TuneIn, Spotify, Deezer, TIDAL, Amazon Music, Music Server, and front/rear USB. AirPlay and Google Cast entries explain how to start a session from a sender device.
- Show the receiver-reported NET service under the track title and the Cast app name when available. Clear stale metadata when changing services. Preserve artwork proportions, retry late images, and keep the layout stable when covers arrive or briefly drop out during TuneIn playback.
- Add a last-played-track sensor with title, artist and source where available. It restores its last value, avoids logging station-only announcements as tracks, and supports a five-track history dialog with timestamps and a link to the native sensor history.
- Add a dedicated TuneIn dialog with search, regional navigation, paged station lists, and per-user favorites. Tap a station to play or tap its star to save it. If a favorite moved, recover an exact match or display the candidates for confirmation.
- Expand the shared TuneIn search beyond the immediate Local Radio list: search regional alphabet and popular lists, follow additional station pages, and prefer exact matches.

### FM and DAB radio

- Add dedicated FM and DAB dialogs with separate Home Assistant favorites and all 40 shared AVR preset slots. Show the stored station or frequency and FM/DAB type when known, and mark empty slots.
- For FM, enter a frequency directly or step/seek up and down using the receiver's current Manual/Auto mode, then save the result under a name. Refresh the displayed frequency after changing sources without overwriting an unsaved edit.
- For DAB, search the cached service list, step between stations, refresh the cache from the services known to the AVR, and save named favorites. An antenna scan for new services is still started on the receiver.
- Recall or store AVR presets from either radio dialog. Verify the selected station and slot, and require explicit confirmation before overwriting an occupied slot. Expose the radio operations through the `onkyo_receiver_plus.radio_control` action.

## 0.5.10

- Expand the remote with standby, display info, input stepping, and the Movie/TV, Music, and Game listening-mode buttons from the Onkyo web interface.
- Add independent Zone 2 controls for power, mute, input, and volume on compatible receivers.
- Update the example Home Assistant dashboard card with all 24 Main and Zone 2 buttons.

## 0.5.9

- Show the current input label (including configured name and HDMI prefix) in the media-title area when there is no track or station metadata.
- Add native device-page buttons for opening full AVR Setup and the separate Quick Menu, respecting receiver-reported menu keys and power state.
- Add AVR Setup to the example remote card.
- Show the artist under the title for NET playback (for example Google Cast / YouTube Music). The receiver already reported it, but HA's frontend only displays the artist line when the entity's media type is `music`; the entity now reports that for NET audio.

## 0.5.8

- Refresh receiver input names and HDMI assignments over the shared connection when opening options, instead of only displaying the startup cache.
- Use receiver names as defaults for newly selected inputs when automatic name import is enabled; preserve custom HA aliases.
- Expand the English and German documentation with the complete control inventory, radio device-page workflows, direct DAB presets, metadata/artwork, automation examples, Cast setup and current limitations.

## 0.5.7

- Fix integration reloads and options changes failing during HA's on-unload cleanup: the radio cleanup callback now returns `None` instead of the removed FM/DAB object tuple.
- Cover repeated setup/unload cycles using Home Assistant's actual config-entry cleanup processor.

## 0.5.6

- Split the DAB browser into All stations (cached full list) and Presets (actual AVR memory slots).
- Recall DAB hardware presets directly through PRS, without stepping or muting. Refresh preset metadata when opening the folder and verify the selected preset explicitly.
- Fix NRI preset IDs: these are hexadecimal, so `0e` is slot 14 and `28` is slot 40. Previously entries containing letters were ignored and numeric-looking IDs above 9 were misnumbered.

## 0.5.5

- Fix TuneIn navigation timeouts when the receiver shortens a folder title (for example, "Dance & Electronic" becomes "Dance "). Verify the selected row and the expected child menu layer instead of requiring identical header text.
- DAB station selection uses the shorter direction through the cached service list instead of always stepping forward; it does not rerun enumeration.

## 0.5.4

- Fix false FM tuning errors caused by old frequency reports arriving before the requested frequency. Serialize tuning requests and wait for an exact confirmation instead of accepting the first TUN reply.

## 0.5.3

- Display the current DAB service name when no track title is available. For FM, use the name saved for the actual tuned frequency, falling back to the frequency itself.
- Request tuner station metadata on source updates, including reconnects; ignore stale tuner replies on other sources.

## 0.5.2

- Added native device-page FM name/frequency fields, save/delete buttons and a saved-station editor; no developer tools required.
- Fixed the registered FM action handlers and async radio callbacks that could terminate the shared receiver connection.
- DAB enumeration now runs explicitly in the background with a device-page button and status sensor. Stepping is muted, including station selection; incomplete scans keep the previous cache.
- Fixed radio media IDs and search responses, and use name-based FM IDs to avoid selecting a different station after deletion.
- Removed recursive NET metadata queries, isolate failing status callbacks, retry dropped connections, and explicitly close the old connection task on unload.
- Fetch receiver artwork through the media-player image proxy, stripping CGI headers embedded in the JPEG body; refresh artwork on metadata changes.

## 0.5.1

- Added a DAB+ media browser: on first open the integration steps through the receiver's scanned services once (with the receiver muted, source and mute state restored afterwards), caches the list persistently, and then offers instant browsing and searching. A "Rescan services (muted)" entry refreshes the list after a new DAB scan.
- Added an integration-owned FM station book with user-chosen names and manual frequencies (87.5–108.0 MHz in 50 kHz steps), browsable and searchable even while the receiver is off. New services `save_fm_station` and `delete_fm_station` manage entries; the receiver's tuner presets are not modified.

## 0.5.0

- Fixed the remote entity: `remote.send_command` failed with a missing-argument error because Home Assistant passes the service data as keyword arguments.
- Show title, artist, album and album artwork for NET sources (TuneIn, Spotify, ...). The receiver's anonymous `album_art.cgi` endpoint provides the artwork.
- Added a tuner preset select listing the stored FM/AM/DAB presets with their receiver-reported names. The receiver provides no station lists, only presets; presets empty at first show up after storing them on the AVR.

## 0.4.2

- The eISCP media player now rejects unsupported `play_media` content (such as stream URLs) with a clear error instead of silently ignoring it, and tuner presets require an FM/AM/DAB input.

## 0.4.1

- Fetch the current TuneIn title even when playback was already active or started from the receiver, rather than waiting for Home Assistant to start a station.

## 0.4.0

- Added a TuneIn media browser for the TX-NR6050: receiver-reported categories, favorites and nested folders, pagination, and station playback.
- Added search within the open TuneIn category, or in Local Radio and My Presets when searching from the TuneIn root.
- Display the receiver-reported TuneIn title during playback.

## 0.3.1

- Added a main-zone Home Assistant remote for eISCP receivers, including OSD navigation, playback keys, safe volume steps, and configured input selection. TX-NR6050 is the reference model; supported keys vary with the receiver.
- Added a reusable example dashboard card that can target different Home Assistant remote entities.

## 0.3.0

- Renamed the integration and Home Assistant domain to **Onkyo Receiver Plus** (`onkyo_receiver_plus`).
- Added bundled Home Assistant icon and logo.
- Pull requests and branch pushes build tested manual-install and HACS ZIPs. Version tags create an unpublished GitHub release draft.
- This is a fresh installation for users of the earlier `onkyo_extended` build. The older entry and its entities are not modified or migrated automatically.

## 0.2.2

- Added AccuEQ, manual EQ presets, the digital filter, stereo speaker assignment, Cinema Filter, ARC, and signal-dependent DTS:X dialog control.
- Added HDMI sub-output routing, Network Standby status, and DTS:X Dialog Control availability.
- Diagnostic exports omit custom input and listening-mode labels.

## 0.2.1

- Added receiver temperature, firmware version, and speaker configuration.

## 0.2.0

- Grouped all entities per receiver and added more audio, video, tuner and setup controls for the TX-NR6050.
- Setup displays receiver-reported input names with their physical HDMI ports.

## 0.1.x

- Added the temporary subwoofer level, stepwise volume on the standard media player, and input naming.
