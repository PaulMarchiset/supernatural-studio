; Crochets de l'installateur NSIS (tauri.conf.json → bundle.windows.nsis.installerHooks).
;
; - Images et vidéos : Supernatural Studio apparaît dans « Ouvrir avec » (clic
;   droit), SANS devenir l'application par défaut : on ajoute seulement une
;   entrée OpenWithProgids pour chaque extension.
; - .pmx et .pmp : l'association (ouvrir au double-clic) est faite par Tauri
;   (bundle.fileAssociations, ProgID « SupernaturalStudio.Project » et
;   « SupernaturalStudio.Package ») ; on leur donne ici l'icône des projets
;   (pmx.ico, installée par bundle.resources).

!define CFX_MEDIA_PROGID "SupernaturalStudio.Media"
!define CFX_PROJECT_PROGID "SupernaturalStudio.Project"
!define CFX_PACKAGE_PROGID "SupernaturalStudio.Package"

!macro CFX_OPENWITH EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${CFX_MEDIA_PROGID}" ""
!macroend

!macro CFX_OPENWITH_REMOVE EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${CFX_MEDIA_PROGID}"
!macroend

!macro CFX_ALL_EXTS MACRO
  !insertmacro ${MACRO} "jpg"
  !insertmacro ${MACRO} "jpeg"
  !insertmacro ${MACRO} "png"
  !insertmacro ${MACRO} "tif"
  !insertmacro ${MACRO} "tiff"
  !insertmacro ${MACRO} "arw"
  !insertmacro ${MACRO} "dng"
  !insertmacro ${MACRO} "cr2"
  !insertmacro ${MACRO} "cr3"
  !insertmacro ${MACRO} "nef"
  !insertmacro ${MACRO} "raf"
  !insertmacro ${MACRO} "orf"
  !insertmacro ${MACRO} "rw2"
  !insertmacro ${MACRO} "mp4"
  !insertmacro ${MACRO} "mov"
  !insertmacro ${MACRO} "m4v"
  !insertmacro ${MACRO} "mkv"
  !insertmacro ${MACRO} "webm"
  !insertmacro ${MACRO} "avi"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Type « média » : commande d'ouverture et icône de l'app.
  WriteRegStr SHCTX "Software\Classes\${CFX_MEDIA_PROGID}" "" "Supernatural Studio"
  WriteRegStr SHCTX "Software\Classes\${CFX_MEDIA_PROGID}" "FriendlyTypeName" "Supernatural Studio"
  WriteRegStr SHCTX "Software\Classes\${CFX_MEDIA_PROGID}\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\${CFX_MEDIA_PROGID}\shell\open" "FriendlyAppName" "Supernatural Studio"
  WriteRegStr SHCTX "Software\Classes\${CFX_MEDIA_PROGID}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  !insertmacro CFX_ALL_EXTS CFX_OPENWITH
  ; Icône des projets .pmx.
  WriteRegStr SHCTX "Software\Classes\${CFX_PROJECT_PROGID}\DefaultIcon" "" "$INSTDIR\pmx.ico"
  WriteRegStr SHCTX "Software\Classes\${CFX_PACKAGE_PROGID}\DefaultIcon" "" "$INSTDIR\pmx.ico"
  ; Prévenir l'Explorateur (icônes et menu « Ouvrir avec » à jour sans redémarrer).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro CFX_ALL_EXTS CFX_OPENWITH_REMOVE
  DeleteRegKey SHCTX "Software\Classes\${CFX_MEDIA_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\${CFX_PROJECT_PROGID}\DefaultIcon"
  DeleteRegKey SHCTX "Software\Classes\${CFX_PACKAGE_PROGID}\DefaultIcon"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
