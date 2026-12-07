; Menu de contexto do Windows: "Abrir com Dev Brook" (pastas e fundo de pasta).
; Instalação por usuário (installMode currentUser) -> chaves em HKCU, sem admin.

!define DB_MENU_KEY_DIR "Software\Classes\Directory\shell\DevBrook"
!define DB_MENU_KEY_BG "Software\Classes\Directory\Background\shell\DevBrook"

!macro DevBrookAddContextMenu
  ${If} $LANGUAGE == 1046
    StrCpy $R8 "Abrir com Dev Brook"
  ${Else}
    StrCpy $R8 "Open with Dev Brook"
  ${EndIf}

  ; Clique com o botão direito sobre uma pasta
  WriteRegStr HKCU "${DB_MENU_KEY_DIR}" "" "$R8"
  WriteRegStr HKCU "${DB_MENU_KEY_DIR}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr HKCU "${DB_MENU_KEY_DIR}\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; Clique com o botão direito no espaço vazio dentro de uma pasta
  WriteRegStr HKCU "${DB_MENU_KEY_BG}" "" "$R8"
  WriteRegStr HKCU "${DB_MENU_KEY_BG}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr HKCU "${DB_MENU_KEY_BG}\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%V$\""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Já habilitado numa instalação anterior (atualização): só atualiza o caminho.
  ClearErrors
  ReadRegStr $R9 HKCU "${DB_MENU_KEY_DIR}\command" ""
  ${If} $R9 != ""
    !insertmacro DevBrookAddContextMenu
  ${Else}
    ${If} $LANGUAGE == 1046
      MessageBox MB_YESNO|MB_ICONQUESTION "Adicionar a opção $\"Abrir com Dev Brook$\" ao menu de contexto do Windows (clique direito em pastas)?" /SD IDYES IDNO db_skip_menu
    ${Else}
      MessageBox MB_YESNO|MB_ICONQUESTION "Add $\"Open with Dev Brook$\" to the Windows context menu (right-click on folders)?" /SD IDYES IDNO db_skip_menu
    ${EndIf}
    !insertmacro DevBrookAddContextMenu
    db_skip_menu:
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Em atualização a chave é mantida; só some na desinstalação de verdade.
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "${DB_MENU_KEY_DIR}"
    DeleteRegKey HKCU "${DB_MENU_KEY_BG}"
  ${EndIf}
!macroend
