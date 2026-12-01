# 安卓本機瀏覽器試玩

在執行酒館的安卓手機上另開一個 Termux 會話。進入本檔案所在目錄，執行 `bash browser.sh`。第一次會下載 Firefox 和顯示服務，並提示設定 VNC 密碼。之後用同一條命令啟動。

保留這個會話，在安卓系統瀏覽器中開啟 `http://127.0.0.1:6089/vnc.html?autoconnect=1&resize=scale`，輸入剛設定的密碼。使用帶試玩入口的外掛時，也可以從本機酒館的小手機瀏覽器點「連線本機 Firefox」。接下來在畫面裡的 Firefox 位址列輸入網址。觸屏鍵盤可從畫面左側的 noVNC 抽屜喚起。

回到啟動服務的 Termux 會話按 Ctrl+C，即可關閉本次 Firefox 和顯示服務。下次啟動會沿用獨立的 Firefox 配置。聲音由本機 PulseAudio 輸出。影片流暢度、聲音和後臺執行需要在實際機型上測試。
