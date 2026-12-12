# 開發進度

## 2026-12-05 狀態盤點與 12A 並排截圖重拍

- **檢查**（x86_64，commit `fca3295`）：`go vet`、`go test ./...` 通過；`tsc` 通過；vitest 1064 通過、70 略過。未跑瀏覽器 E2E、`make test-race`、arm64 建置、`kicad-cli` 差分。
- **並排截圖**：KiCad 10.0.8（`webos-kicad-ui:10.0.8`，無網路容器）與臨時 WebOS 實例（headless Chromium，1400×900），demo `complex_hierarchy` 的原理圖與符號 `7805`。**待使用者確認**。截圖不進版本控制。
- **看到的差異（原理圖）**：沒有 Selection Filter 面板；圖框缺參考格編號與完整標題欄；階層圖紙的框線與文字是紫色（KiCad 為暗紅框、青色名稱）；`PWR_FLAG` 的值文字沒有顯示；欄位下方的紫色標記沒有出現（用途未查）；面板標題是 Hierarchy Navigator（KiCad 畫面為 Schematic Hierarchy）；狀態列格式不同；畫布底色與格點密度不同。
- **看到的差異（符號編輯器）**：沒有 Selection Filter 面板與下方訊息面板；腳位電氣型別文字（Input、Power output）沒有顯示；沒有原點座標軸；Reference／Value 欄位是灰色（KiCad 為青色）；畫布底色是白色；函式庫面板的版面與搜尋列不同，且有中文按鈕。
- **截圖限制**：WebOS 在桌面視窗內（多了標題列與工作列，畫布較小）；擷取用的 headless 環境缺中文與符號字型，方塊字不是介面本身的差異。原理圖載入時有 3 個 `/api/fs/stat` 404。

## Phase 16：PCB 進階佈線與調校 — 完成

- **2026-12-12**：**16-N Phase 16 驗收**（D16-14）。
  - **在真實板子上重佈**：把 KiCad 範例板上一些網路的走線拿掉，用佈線工具照原本的轉角佈回去：video 的兩顆 160 腳 QFP 周圍 54 條（4 層換層）、cm5_minima 的 CM5 連接器逃逸到內層 15 條、MIPI DPHY 五對差分對。全部佈完，DRC 和原板一樣；kicad-cli 對佈好的板子報的違規和原板逐筆相同。
  - **在瀏覽器裡佈**：用真的滑鼠與鍵盤在 PCB 編輯器裡佈 DPHY 五對（按 6、移動、點擊、V 換層、Ctrl+S），存出來的板子和 KiCad 原板逐段相同，kicad-cli 的 DRC 也相同。
  - **調校**：在 cm5_minima 上做單線、差分對與延遲目標的調校，DRC 沒有新的違規。
  - **長度與延遲**：佈好、調校後的板子用 kicad-cli 量，長度與延遲和我們的相同（有弧的長度最多差 0.0003 mm）。
  - **速度**：每次移動游標的佈線計算 p95 在 11～31 ms（目標 < 50 ms）。大板子上點擊變快了（video 從平均 138 ms 到 48 ms）：飛線只算正在佈的網路、焊盤先用外接圓篩掉、格點索引改用數字鍵。
  - **修正**：調校時旁邊太擠的地方不再硬放蛇形（原本會撞到旁邊的走線）；差分對在出焊盤附近點擊時 P／N 不再交叉，45° 轉角的內側間距足夠；存檔的差分對和 KiCad 一樣每條 12 段（原本轉角多分一段、過孔前留 1 nm 的小段）；瀏覽器裡游標有 nm 級誤差時差分對不再折一下。
  - **和 KiCad 可能不同的地方**：Walk around 繞圓角焊盤時照直角算，貼著焊盤角的線有時到不了，要換 Highlight collisions 放。
- **2026-12-12**：**16-M 時域調校與調校設定檔**（D16-13）。
  - **Board Setup › Tuning Profiles**：新增、刪除設定檔（單線或差分），每層的參考層、線寬、間距與延遲（ps/cm），過孔的全域延遲與覆寫；Net Classes 頁可以指定類別用哪個設定檔。存進 `.kicad_pro` 的格式和 KiCad 相同。
  - **延遲計算**：每層走線長度 × 那層的延遲 ＋ 過孔延遲 ＋ 焊盤的 die delay，和 KiCad 算出的相同（到 0.01 ps）。
  - **Net Inspector 的 Time Domain**：長度欄改成延遲（ps），報告檔也是。
  - **以延遲為目標的調校**：Tuning Pattern Properties 選 Target Delay，小框顯示 current delay；單線、差分對、偏移都能用，存檔和 KiCad 相同。
  - **DRC**：自訂規則的 length／skew 約束（mm 或 ps）開始檢查，訊息和 kicad-cli 相同。
  - **還沒做**：設定檔表格的 ⟳（依阻抗自動算線寬與延遲）、DRC 規則裡的 `A.fromTo()`。
- **2026-12-12**：**16-L 差分對長度與偏移調校**（D16-12）。
  - **Tune Length of a Differential Pair（熱鍵 8）**：在差分對的一條線上點起點、拉到終點，兩條線一起換成同心的蛇形，長度剛好是目標；圓角或斜角都和 KiCad 相同。
  - **Tune Skew of a Differential Pair（熱鍵 9）**：只在較短的那條加蛇形（往離開對方的那側），讓兩條的長度差剛好是目標偏移；小框顯示 current skew。
  - **障礙物**：蛇形碰到板框（或別的東西）時振幅停在不碰到的位置，另一側照常。
  - **對話框**：差分對、偏移各有自己的預設值與示意圖，偏移的欄位是 Target Skew。
  - **選取**：點在蛇形範圍裡就選到整個圖樣；Properties 面板與訊息面板顯示兩條線的長度或偏移。
  - **和 KiCad 不同的地方**：只有一側被擋時，KiCad 另一側每個轉彎的振幅不一樣，我們用同一個（總長相同）。
- **2026-12-12**：**16-K 單線長度調校**（D16-11）。
  - **Tune Length of a Single Track（熱鍵 7）**：游標移到走線上顯示目前長度，點起點、拉到終點，中間換成蛇形，長度剛好是目標；再點一下放下。
  - **Length Tuning Settings（Ctrl+L）**：Tuning Pattern Properties 對話框，設目標長度、振幅、間距、圓角或斜角、單邊。沒設目標長度時不放蛇形（和 KiCad 一樣）。
  - **1～4**：調間距與振幅。
  - **蛇形存成 tuning pattern**：存檔和 KiCad 相同；點蛇形選到整個圖樣，E 改設定、Delete 刪掉並換回直線、Properties 面板可改、Edit › Update All Tuning Patterns 全部重做。
  - **畫面**：預覽、長度小框、選取框照 KiCad。
- **2026-12-12**：**16-J 差分對**（D16-10）。
  - **Route Differential Pair（熱鍵 6）**：在 _P／_N 或 +／− 成對網路的焊盤上按 6，兩條線一起佈；線寬、間距來自網路類別的差分對設定。
  - **出焊盤與收尾**：照 KiCad 先直走再 45° 收到線距；游標移到對方那一對焊盤上時自動接進去，點一下完成。End 結束。
  - **過孔對**：V 放兩個過孔，換層後繼續佈。
  - **繞行**：兩條線各自繞過障礙物（Walk around 與 Shove 錄到的結果一樣）；Highlight collisions 碰到東西時不給放。
  - **右鍵 Select Differential Pair Dimensions**：Use Net Class Values／Use Custom Values…（Differential Pair Dimensions 對話框）。
  - **畫面**：兩條線頭、兩條網路提亮、訊息面板（Routing Diff Pair、Diff Pair Gap）照 KiCad。
  - **順便修好**：PCB 編輯器的 End 熱鍵之前沒有作用（只有右鍵 Finish 能用）。
  - **驗證**：KiCad 錄了 21 個實驗，重播後存檔全部相同（瀏覽器實測也相同）；佈線中、過孔對、右鍵選單、對話框截圖對照。
  - **和 KiCad 不同**：線頭顏色差一點（單線也一樣）；自訂尺寸時訊息面板的來源文字沒錄到（推定）。
- **2026-12-11**：**16-I 推擠（Shove）**（D16-9）。
  - **Interactive Router Settings › Shove**：佈線時碰到別的網路的走線會把它推開，一條推一條（連續推好幾條平行線），推出來的線自動整理成 45°；碰到獨立的過孔把它推開。
  - **焊盤推不動**：線頭先繞過焊盤；被推的線碰到焊盤時繞過去。
  - **游標拉回時回彈**：推開的線跟著回到原位。
  - **Shove vias 關掉**：過孔不推，線頭繞過它。
  - **D 拖曳時推擠**：Shove 模式下用 D 拖一段走線或轉角，也會推開旁邊的線。
  - **畫面**：被推的線即時畫在新位置（佈線時有灰色間距外框，拖曳時沒有，和 KiCad 一樣）。
  - **驗證**：KiCad 錄了 15 個實驗，12 個重播後存檔相同（瀏覽器實測也相同）；推擠中的畫面截圖對照。
  - **和 KiCad 不同**：被推的線卡到焊盤時繞法不同（間距一樣）；沒有網路的線頭吸到別的線的端點時，KiCad 會移動那個端點，我們不會；座標有 1～3 nm 的取整差異。

- **2026-12-11**：**16-H 拖曳走線**（D16-8）。
  - **D（Drag 45 Degree Mode）**：游標放在走線上按 D，拖一段時相鄰的段跟著調整、保持 45°；放在轉角上拖轉角；放在過孔上拖過孔，接在上面的走線跟著重畫。點一下固定，Esc 取消。
  - **G（Drag Free Angle）**：自由角度，轉角和過孔直接跟著游標；拖一段時動的是比較近的那個轉角（和 KiCad 一樣，連線頭也會被拖離焊盤）。
  - **選取工具直接按住走線拖**：和 D 一樣（Preferences › Editing Options › Track mouse-drag mode 可以改成 Move 或 Drag (free angle)）；右鍵選單的 Drag 45 Degree Mode、Drag Free Angle 也能用。
  - **Walk around**：拖出來的線碰到別的走線或過孔時繞過去。
  - **Interactive Router Settings › Optimize entire track being dragged**：勾了之後整條線順便合併轉角，和 KiCad 一樣。
  - **驗證**：KiCad 錄了 28 個實驗，重播後存檔都相同（瀏覽器實測也相同）；拖曳中的畫面截圖對照。
  - **還沒做**：拖封裝時帶著走線、Shove 模式的拖曳（16-I）；Smooth dragged segments 關掉時和 KiCad 錄到的結果一樣，沒有另外的差別。

- **2026-12-11**：**16-G 選取連線、取消佈線、切斷走線、清理走線**（D16-7）。
  - **U（Select/Expand Connection）**：第一次沿著走線選到交叉點、過孔或焊盤為止；再按一次經過過孔選到焊盤為止；再按一次經過焊盤。
  - **Back、Unroute Selected、Shift+Del**：Back 刪選取的那段；右鍵 Unroute Selected 把選取的走線、焊盤或封裝連著的走線與過孔刪到焊盤為止；Shift+Del 刪到交叉點、過孔或焊盤為止。
  - **Break Track**：走線上按右鍵選 Break Track，在那個位置切成兩段。
  - **Tools › Cleanup Tracks & Vias…**：KiCad 的對話框，七個清理項目與篩選；Build Changes 列出要改的、Update PCB 才清理。重複的走線一定刪；短路、懸空、只接到一層的過孔、焊盤裡的走線、共線合併都和 KiCad 一樣，懸空的會一輪一輪刪。
  - **點選**：走線蓋在焊盤上時選走線（16-F 那一下雙擊也一樣了）。
  - **驗證**：KiCad 錄了 33 個實驗，重播後存檔都相同（瀏覽器實測也相同），清理對話框的清單和 KiCad 一樣；截圖對照。
  - **還沒做**：清理前後重新填充覆銅（Refill zones）、在清單點一列時於板上標示。

- **2026-12-11**：**16-F 從選取開始佈線、從另一端、嘗試完成**（D16-6）。
  - **Route Selected（Shift+X）**：選焊盤或封裝後按 Shift+X，從焊盤一個一個開始佈，一條接好就換下一個；Esc 一次就結束。Shift+E 從飛線的另一端佈回來。
  - **Attempt Finish（F）**：佈線中按 F，線頭自己接到目標（Walk around 時繞過障礙物）；接不上時線頭畫到目標、讓你接手。
  - **Shift+F**：選的焊盤一條一條自動接，遇到接不上的就停在那一條。
  - **Ctrl+E**：從飛線另一端重新開始佈，佈回來時和已經佈的段合成一條。
  - **驗證**：KiCad 錄了 20 個實驗，重播後存檔都相同（瀏覽器實測也相同）；截圖對照。
  - **小差別**：佈完時那一下雙擊，KiCad 選到走線並開屬性，我們選到焊盤（16-G 已改成選走線）。

- **2026-12-11**：**16-E 過孔種類、換層、層對、多層板**（D16-5）。
  - **盲埋孔與微孔**：Alt+Shift+V、Ctrl+V 在佈線中帶一個盲埋孔或微孔，往層對的另一層；存檔是 `(via blind …)`／`(via micro …)`，跨的層和 KiCad 相同；微孔用網路類別的微孔尺寸。
  - **換層**：+／− 依疊層順序換層（四層、六層都和 KiCad 一樣繞回）；佈線中換層時，起點本來就到得了那一層（例如剛放的通孔）就不再打孔。
  - **選層打孔**：<、Alt+< 與右鍵的 Select Layer and Place Micro Via 開 KiCad 的 Select Layer 小視窗，點一層就帶著過孔到那一層。
  - **層對**：Route › Set Layer Pair… 的 Select Copper Layer Pair 對話框（兩欄選層、預設表格），預設存在專案檔；Shift+V 循環預設；工具列的按鈕畫出目前層對的兩個顏色。
  - **驗證**：KiCad 錄了 41 個實驗，重播後存檔都相同（瀏覽器實測也相同），層對預設的專案檔內容相同；對話框截圖對照。
  - **還沒做**：佈線選單裡的 Route From Other End、Attempt Finish（16-F，已完成）。

- **2026-12-11**：**16-D 線寬、過孔尺寸、佈線中的右鍵選單**（D16-4）。
  - **W／Shift+W、'／\**：預定義線寬與過孔一格一格換，到頭繞回「use netclass」；佈線中換了，線頭跟著變。
  - **和 KiCad 一樣的小地方**：每次佈線中第一下 W 不換（第二下才換），過孔的鍵沒有這回事；從既有走線接著佈時用那條線的寬度（工具列的 Automatically select track width 按著時），接著的段和它合併成一條。
  - **Q**：Track and Via Dimensions 對話框（線寬、過孔直徑、孔徑），OK 後改用自訂尺寸，兩個下拉變空白；對話框記得上次的值。
  - **佈線中按右鍵**：KiCad 的佈線選單（Finish、Undo Last Segment、放過孔、Switch Track Posture、Track Corner Mode、Select Track/Via Width、Interactive Router Settings、Zoom、Grid），Select Track/Via Width 照專案的預定義尺寸列出，勾選和 KiCad 相同。
  - **驗證**：KiCad 錄了 27 個實驗，重播後存檔都相同（瀏覽器實測也相同）；對話框與選單的截圖對照相同。
  - **還沒做**：選單裡的盲埋孔、微孔、選層打孔（16-E）、Break Track、拖曳（16-G、16-H）、調校（16-K）是灰的。

- **2026-12-11**：**16-C 轉角模式與弧形走線**（D16-3）。
  - **四種模式**：Ctrl+W（45°）、Ctrl+Alt+W（90°）、Ctrl+Shift+W（弧 45）、Alt+W（弧 90），Ctrl+/ 依序切換；訊息面板的 Corner Style 跟著變，離開工具後保留。
  - **90°**：水平、垂直兩段，預設先走比較長的方向，/ 換另一個，滑鼠先往哪個方向走就先走那個。
  - **弧**：轉角換成相切的弧，弧的大小取兩段中較短的那段，存檔是 `(arc …)`，座標和 KiCad 逐 nm 相同（一個弧差 1 nm）。
  - **繞行**：弧形模式繞過障礙物時貼著障礙物外緣走、不加弧；90° 模式繞不過去時沒有線頭，都和 KiCad 相同。
  - **還不同**：KiCad 在弧形模式下一邊滑一邊算時，起點會留下一小段（0.03～1 mm），我們沒有；先滑到終點再換模式時兩邊相同。

- **2026-12-10**：**16-B Walk around**（D16-2）。
  - **繞行**：預設的 Walk around 模式下，線頭碰到別的網路的焊盤、一排焊盤、走線、過孔時即時繞過去，形狀照 KiCad（斜上去、沿著障礙物外緣直走、再斜下來；游標偏哪邊就從哪邊繞，一樣時從上面），點擊固定繞好的路徑；游標在障礙物裡或拉出板外時線頭停在前面。錄了 4 段 KiCad（24 個實驗），照錄製的滑鼠軌跡重播，存檔和 KiCad 相同。
  - **覆銅不是障礙物**：KiCad 佈線時直接穿過別的網路的覆銅（之後再重新填），16-A 原本把它當障礙，已改正。
  - **Optimize pad connections**：從焊盤出發時不看滑鼠軌跡只在勾選時才這樣，關掉時照軌跡決定先直或先斜。
  - **速度**：CM5、jetson 兩塊大板上每次移動平均 5～10 ms、最多約 35 ms。
  - **還不同**：先往下再往右的滑鼠軌跡（x2t）KiCad 有時留下三段，規則還看不出來；推擠在 16-I。

- **2026-12-10**：**16-0 準備、16-A 碰撞與 Highlight collisions**（D16-1）。
  - **測試板與重播**：三塊新的實驗板（障礙物、四層、差分對）；oracle 測試與瀏覽器都直接照 KiCad 錄製腳本的步驟重播，之後每段不再手寫操作。瀏覽器重播抓到 W／Shift+W、'／\ 換線寬與過孔尺寸沒有作用，已補上。
  - **碰撞**：佈線時查別的網路的焊盤、走線、過孔、覆銅、銅層圖形、板框與禁止區，間距照 DRC 的規則；碰到的物件畫成亮綠色加間距外框，這時點擊不固定。
  - **Interactive Router Settings**：Highlight collisions 的 Allow DRC violations（照樣標示但會放下）與 Free angle mode（一條直線到游標）照 KiCad；Walk around、Shove 還沒有繞行與推擠，先照 Highlight 標示、不給放。
  - **游標**：佈線與繪圖工具中的十字游標改成不透明（選取時仍是 50%），和 KiCad 相同。

- **2026-12-05**：新增 `pcb-core/router.ts`（45°/90°/弧形轉角、`/` 姿態切換、差分對雙線 `routeDiffPair`、Highlight／Walkaround／Shove 衝突模式、蛇形調校 `buildMeander` 與時域延遲 `lengthToDelayPs`）與 `pcb-core/freerouting.ts`（Specctra DSN 匯出／SES 解析）；`apps/pcb-editor` 接上差分對佈線與 `/` 姿態切換。

## Phase 15：PCB 編輯器核心 — 進行中

- **2026-12-09**：**手動佈線（15-I）**（D15-33）。
  - **Route Single Track（X）**：從焊盤、空白處或走線中間開始，點一下固定、點到同網路就完成，雙擊結束、Esc 取消；V 與 PgUp／PgDn 放過孔換層，Backspace 退一段，/ 換姿態；姿態跟著滑鼠軌跡，線寬與過孔用網路類別或下拉的尺寸。
  - **Place Vias（Ctrl+Shift+X）**：取游標下物件的網路，放在走線上會切開走線。
  - **畫面與資訊**：佈線中其他物件變暗、這條網路提亮，線頭到最近目標的飛線；訊息面板與狀態列的文字照 KiCad；移動封裝時飛線即時更新；Interactive Router Settings 對話框。
  - **對照 KiCad**：28 個錄到的操作自動重播、瀏覽器裡 13 個操作，存出的走線與過孔都和 KiCad 10.0.8 相同；繞線與推擠留在 Phase 16。
- **2026-12-09**：**原理圖的設計區塊與群組**（D15-32）。
  - **Design Blocks 面板**（View › Panels）停在右側，和 PCB 共用搜尋、預覽、右鍵選單與庫表管理；預覽有原理圖的底色與格點。
  - **存成區塊、更新、放置**：整張圖或選取存成區塊，選取會變成連結到區塊的群組；從圖紙／選取更新會先確認再開 Properties；放置時照 KiCad 重新編號（或勾 Keep annotations 保留）、可以連續放、包成群組或放成一張階層圖紙。
  - **群組**：點成員選到整組、畫藍框與名稱，Properties 可改名，Group／Ungroup，刪除群組連同成員。
  - **對照 KiCad**：12 項自動比對與瀏覽器裡 10 個操作，存出的檔都和 KiCad 10.0.8 相同；順帶修正新畫的階層圖紙的欄位位置（和 KiCad 差 0.05 mm）。
- **2026-12-09**：**封裝編輯器的偏好設定**（D15-31）。
  - **Preferences › Footprint Editor 九頁都能用**：新增 Display Options、Grids、Origins & Axes、Colors、Toolbars、User Layer Names，控制項、預設值和順序照 KiCad。
  - **封裝編輯器畫面跟著設定**：有自己的色彩主題（不再用原理圖的）、格點清單與快速格點、依物件換的覆寫格點、格點樣式、和 KiCad 一樣的游標十字線、X／Y 方向反轉、自訂工具列、使用者層的數量與名稱。
  - **修正**：偏好設定裡在原理圖或封裝編輯器的 Colors 頁新增主題後按 OK，會被 PCB 的 Colors 頁蓋掉；現在各頁的修改都會保留。
- **2026-12-09**：**15-H4 之後的缺口：座標與 Grid Settings**（D15-30）。
  - **座標跟著 Origins & Axes**：PCB 編輯器的 Properties 面板與文字、條碼、尺寸標註、圖形對話框裡的座標，改成相對於顯示原點、依 X／Y 方向變號，和 KiCad 顯示的數字相同；輸入時換回板上的座標。
  - **原理圖與符號編輯器的 Grids 頁**：＋／✎ 改開和 KiCad 一樣的 Grid Settings 對話框（單位 mils）；格點清單延伸到頁底、按鈕列在下方。
- **2026-12-09**：**15-H4 PCB 編輯器的偏好設定**（D15-29）。
  - **Preferences › PCB Editor 六頁**：Display Options、Grids、Origins & Axes、Editing Options、Colors、Toolbars，控制項、文字、預設值和版面照 KiCad（標籤與下拉的對齊、Grid Settings 對話框 259×207 都相同）。按 OK 立刻套用。
  - **格點**：格點清單、Alt+1／Alt+2 快速格點、依工具自動換的覆寫格點（走線、過孔、文字、繪圖、封裝）、格點原點；Dots／Lines／Small crosses 三種樣式和最小間距照實測；格點改畫在所有物件底下，和 KiCad 逐像素相同。Grids 頁打開時選取目前格點（原理圖與符號編輯器也改了）。
  - **游標**：Small／Full window／45 degree crosshairs，大小與透明度照實測。
  - **座標**：顯示原點可選頁面、鑽孔／放置原點或格點原點；X、Y 方向可反轉，狀態列和 KiCad 一樣變號。
  - **編輯**：旋轉步進、翻面方向、Esc 清除網路高亮、Ctrl 點擊可改成高亮網路；Pad 編號、Pad 網路名稱、Pad clearance、頁面框的顯示開關。
  - **Colors**：PCB 有自己的色彩主題，115 項色票和 KiCad 同順序、同名稱，右邊用自己畫的示範板即時預覽；和 KiCad 一樣，PCB 的主題下拉沒有 KiCad Classic。
  - **Toolbars**：四條工具列（含 Top auxiliary）可自訂。
  - **錄製**：rec-pcb46～49 共 4 輪（預設值、格點樣式、游標、座標軸、Grid Settings、色票清單、主題下拉）。
  - **驗證**：Chromium 照錄製操作 14 個實驗，六頁與 KiCad 截圖逐頁對照，格線、游標、座標、旋轉、主題、工具列、Ctrl 點擊的結果都和 KiCad 相同；tsc、vitest 全部通過。
  - **與 KiCad 不同／還沒做**：走線上的網路名稱、track clearance 顯示、Constrain H/V/45、弧與走線拖曳模式、磁吸點、Ratsnest 選項、Courtyard 碰撞、自動重填覆銅、cross-probing 還沒有對應功能，控制項停用並說明原因；格點不能命名、X 和 Y 必須相同；Properties 面板的座標還不跟顯示原點。幾個沒錄到的細節是推定的（見 D15-29）。
- **2026-12-09**：**15-H3b 設計區塊**（D15-28）。
  - **Design Blocks 面板**（View › Panels › Design Blocks）：搜尋、函式庫樹（最上面是 Recently Used）、說明、預覽與三個放置選項，版面和 KiCad 相同；面板開關會記住。
  - **存成區塊**：Save Board／Save Selection as Design Block、Save to Linked Design Block、Update Design Block from Board／Selection，寫出的 .kicad_pcb 與 .json 和 KiCad 相同；存選取之後選取變成連結到區塊的群組。區塊的 Properties…、Delete Design Block、New Library…、Pin／Unpin Library 都有。
  - **放置**：Place Design Block（Shift+B）跟著游標放，參考點、群組、重複放置都和 KiCad 一樣；連結群組的右鍵選單有 Place／Save to Linked Design Block。
  - **套用版面**（Apply Design Block Layout）：把區塊的擺放套回板上的連結群組，封裝、走線、過孔的結果和 KiCad 存檔相同；群組不符時開和 KiCad 一樣的報告。
  - **Preferences 選單**：PCB 編輯器也有 Configure Paths…、Manage Footprint Libraries...、Manage Design Block Libraries...。
  - **錄製**：rec-pcb37～45 共 9 輪。
  - **驗證**：新增 16 項 oracle 測試（存整塊板逐字相同；存選取只差 KiCad 每次新產生的欄位 uuid；放置 4 種、套用 4 種與 KiCad 存檔相同）；Chromium 照錄製操作 11 個實驗，放置、存選取（區塊檔與 .json）、套用 4 種的存檔都和 KiCad 相同，面板、4 種右鍵選單、Properties 與報告對話框和 KiCad 截圖對照；15-H2 的 38 個瀏覽器實驗結果不變；tsc、vitest 全部（2086 項）通過。
  - **與 KiCad 不同／還沒做**：預覽沒有格點；面板的樹比 KiCad 矮（WebOS 視窗較小）；不是 KiCad 存過的板子存成區塊時，表頭不會像 KiCad 那樣補齊。幾個沒錄到的細節是推定的（見 D15-28）。原理圖的設計區塊（13B）還沒做。
- **2026-12-09**：**15-H3a 多通道**（D15-27）。
  - **產生規則區**（Tools › Multi-Channel › Generate Placement Rule Areas）：可以依子圖紙、元件類別或群組產生放置規則區，外框、名稱、設定和存檔格式都和 KiCad 相同；可選擇取代既有的規則區、把封裝和規則區組成群組。
  - **Repeat Layout**：先選參考規則區，或在畫布上點（游標旁顯示 KiCad 的提示），對話框可選錨點封裝、要複製到哪些目標通道、要不要複製走線與其他物件、要不要組成群組。目標通道的封裝位置、欄位、走線與過孔、規則區外框都照 KiCad 複製。
  - **規則區的 Placement 頁**：可以設定規則區放置哪張子圖紙、哪個元件類別或哪個群組的元件，或不放置。
  - **規則區看得到、點得到了**：之前 PCB 編輯器完全沒畫規則區，也點不到；現在照 KiCad 畫外框，可以點選、拖曳控制點，Properties 和訊息面板內容和 KiCad 相同。點在規則區邊上、旁邊又有封裝時，選到的東西和 KiCad 一樣。
  - **網路**：沒接東西的過孔碰到覆銅時，改成覆銅的網路（KiCad 的行為）。
  - **錄製**：rec-pcb34～36 共 3 輪，14 個實驗。
  - **驗證**：新增 10 項 oracle 測試，9 個 KiCad 存檔的摘要（封裝、規則區、走線、群組）全部相同；Chromium 照錄製操作 12 個實驗，存檔摘要都和 KiCad 相同，兩個對話框、挑選提示、Properties、訊息面板與 KiCad 截圖逐一對照；15-H1、15-H2 的瀏覽器實驗結果不變；console 沒有錯誤；tsc、vitest 全部（2070 項）通過。
  - **與 KiCad 不同／還沒做**：KiCad 在一個特殊情況（目標區原本在群組裡、在進入的群組裡選參考區）會把群組換掉並把複本加進進入的群組，這裡刻意不跟。幾個沒錄到的細節是推定的（見 D15-27）。設計區塊見 15-H3b。
- **2026-12-09**：**15-H2 群組與移動後的網路**（D15-26）。
  - **群組**：右鍵 Grouping › Group Items／Ungroup Items／Add Items／Remove Items。點群組的任何成員（包括成員封裝的焊盤與文字）或框選碰到它，選到的是整個群組，畫洋紅色外框；拖曳、R、F、M、Shift+M、Delete、L、Ctrl+D 都作用在整個群組，旋轉中心和存檔結果與 KiCad 相同。巢狀群組也可以。有名稱的群組在外框上方顯示名稱。
  - **進入群組**：雙擊進入，裡面可以單獨選成員、移出成員；Esc 先清選取、再按一次離開；右鍵選單多一項 Leave Group。
  - **Group Properties**（E）：改名稱、Library link、鎖定，成員清單可以從畫布加入或移出。Properties 面板與訊息面板顯示群組的名稱與成員數；多選時的訊息面板也照 KiCad。
  - **提示列**：選了焊盤要加入群組時，畫布上方顯示 KiCad 的警告列（Footprint items cannot be grouped separately from their parent footprint.）。
  - **焊盤**：照 KiCad，選了焊盤按 M 會移動整個封裝；從焊盤拖曳不會把焊盤拉離封裝（原本會），只把選取改成焊盤和它的封裝。
  - **訊息面板**：種類不同的多選顯示「Selected Items｜3 (Text: 1, Track: 1, Via: 1)」與共同的網路；通孔焊盤寫成「PTH pad 1 [N3] of P2」。
  - **移動後的網路**：KiCad 在開檔與每次修改後，會讓走線和過孔跟著它碰到的焊盤改網路。規則從 9 組錄製實驗歸納（15-H1 的 mxmulti、pack 也符合）；我們也在開檔和每次修改後做，改網路併進同一個復原步驟，一次 Ctrl+Z 就回到原狀。19 塊示範板開檔後完全不變。
  - **錄製**：rec-pcb28～33 共 6 輪（群組 30 個、網路 9 個、拖曳與焊盤 8 個實驗）；群組框的邊距與命名群組的標題列在三種縮放下量過。
  - **驗證**：placement 的 oracle 測試新增 9 項（共 31 項），27 個 KiCad 存檔逐行相同；Chromium 照錄製操作 38 個實驗，24 個存檔逐行相同，其餘物件或結構相同；訊息面板文字與 KiCad 相同，畫面與 KiCad 截圖逐一對照；15-H1 的 20 個實驗結果不變；console 沒有錯誤；tsc、vitest 全部（2060 項）通過。
  - **與 KiCad 不同／還沒做**：兩個物件時 KiCad 的訊息面板另有兩者的間距、混合選取另有選取面積，沒做；群組名稱用瀏覽器的斜體字（KiCad 是筆畫字型）；改網路後走線在檔案裡的順序可能和 KiCad 不同（KiCad 依開檔時網路出現的順序排，物件相同）；覆銅不參與網路重算。設計區塊與多通道（15-H3）還沒做。
- **2026-12-09**：**15-H1 放置與排列、PCB 右鍵選單**（D15-25）。
  - **右鍵選單**：在畫布上按右鍵打開 KiCad 10.0.8 的選單，依選取的物件種類組合（13 種選取各錄了一份）；Locking、Attributes、Zoom、Grid 子選單的項目與勾選狀態照 KiCad。游標在已選取的物件上時保留選取。
  - **Position**：Move Exactly（Shift+M）、Position Relative To（Shift+P，可在畫布上點參考物件或點）、多選時繞選取中心旋轉。
  - **Create Array**（Ctrl+T）：格狀與圓形陣列，新編號與 KiCad 相同。
  - **Align/Distribute**：6 種對齊與 4 種分佈，參考物件是按右鍵時游標下的物件。
  - **其他**：Lock／Unlock（L）、Duplicate（Ctrl+D，複本跟著游標，點一下放下）、Swap（Alt+S，位置、角度與面一起換）、Pack and Move Footprints（P）。
  - **規則來源**：全部從 KiCad 存出的檔量出（rec-pcb26～29 共 4 輪錄製）。多選旋轉中心要用 KiCad 的封裝外框（含欄位文字），所以用 pcbnew 模組量了文字外框，歸納出寬高公式，逐 nm 相同。
  - **驗證**：placement 的 oracle 測試 22 項與 KiCad 存檔相同；Chromium 照錄製操作 20 個實驗，13 個存檔逐行相同，其餘的封裝或物件相同；console 沒有錯誤。
  - **與 KiCad 不同／還沒做**：KiCad 按 M、P 後會把游標移到參考點，瀏覽器做不到——Pack 改成第一次移動滑鼠時參考點才跳到游標。移動後焊盤壓到走線時 KiCad 會改網路，留到 15-H2。Grouping 子選單（15-H2）、設計區塊與多通道（15-H3）還沒做。
- **2026-12-09**：**15-G3 Net Inspector**（D15-24）。
  - **面板**：View › Panels › Net Inspector 打開，位置照 KiCad 10.0.8 停在畫布下方、左右工具列之間；Filter 搜尋框、齒輪選單、可排序與調欄寬的表格，欄寬、列高與 KiCad 相同。大板只畫看得到的列。
  - **數值**：每個網路的 Total／Via Count／Via Length／Track Length／Die Length／Pad Count 與每個銅層的長度，規則全從 KiCad 的表格歸納：走線伸進焊盤與過孔的部分怎麼算、過孔長度怎麼取疊層高度、網路類別的萬用字元與正規表示式。13 塊範例板 3492/3572 個網路完全相同。
  - **選單**：齒輪（Filter by Net Name／Netclass、Group by Netclass、自訂群組、Show Zero Pad Nets、Show Unconnected Nets、Show Time Domain Details、Save Net Inspector Report...、Show / Hide Columns）、欄位標題右鍵（Auto-fit）、列右鍵（Highlight／Clear Net Highlighting、Rename／Delete Selected Net、Add Net...）。報告檔與 KiCad 逐字相同。
  - **網路高亮**：列右鍵或在畫布上按 ` 高亮游標下物件的網路（同一個再按一次清除），~ 清除。
  - **順便修正**：網路類別的樣式也接受正規表示式（淚滴也用到），tiny_tapeout 的 cinc／out3 因此分到正確的類別。
  - **驗證**：tsc、pcb-core／PCB 編輯器／kicad-ui 測試 525 項通過；Chromium 在 pic_programmer 上照錄製操作：三個選單的項目與勾選狀態、分組、排序、Time Domain、篩選與 KiCad 相同；改名與刪除網路後存檔、Ctrl+Z 後存檔回到原檔；console 沒有錯誤。
  - **與 KiCad 不同／還沒做**：5 塊板共 10 個網路的長度不同（D15-24 列出）；自訂群組、改名／刪除／新增網路的對話框與網路高亮的樣子沒有錄到，是自己設計的；最大的板（vme-wren）重算約 1.2 秒，面板開著時編輯後會延後重算。
- **2026-12-09**：**15-G2 淚滴與 Set Teardrops 對話框**（D15-23）。
  - **對話框**：Edit › Edit Teardrops… 開 Set Teardrops，版面照 KiCad 10.0.8：Scope（PTH pads、SMD pads、Vias、Track to track）、Filter Items（網路、網路類別、層、Round pads only、Existing teardrops only、Selected items only）、Action（Remove teardrops、Remove all teardrops、Add teardrops with default values for shape、Add teardrops with specified values:）。「Edit default values in Board Setup」開 Board Setup 的 Teardrops 頁。Apply 套用但視窗留著，每次 Apply 是一個復原步驟。
  - **產生淚滴**：全部規則從 KiCad 存出的檔量出（3 次錄製、2 塊實驗板、8 塊範例板），包括多邊形化、尺寸、跨兩段、焊盤上的點、碰撞與間距、穿過焊盤的走線、Prefer zone connection、走線對走線。寫進檔案的格式與 KiCad 相同。
  - **驗證**：實驗板 tdlab2 的 4 種設定全部與 KiCad 完全相同；tdlab 只差圓弧那 2 格與 1 個已知情形；8 塊範例板 3522/3740 個淚滴與 KiCad 完全相同。對話框的 5 個實驗寫入的參數區塊與 KiCad 逐字相同、位置相同。Chromium 照錄製操作並存檔，淚滴的文字與 KiCad 只差 priority 序號；Ctrl+Z 一步回到原檔。
  - **順便修正**：三態勾選框在「不確定」時點一下改成變成不勾，和 KiCad 相同（原本會變成勾）。
  - **與 KiCad 不同／還沒做**：圓弧走線、自訂與梯形焊盤不做淚滴；Curved edges 是近似曲線；編輯走線後不會自動更新淚滴；對話框設定是否該記住沒有錄到（我們在同一次執行中記住）。
- **2026-12-09**：**15-G1 Board Setup 全部分頁**（D15-22）。
  - **分頁**：File › Board Setup... 的 18 頁都能讀寫，包括 Board Editor Layers、Physical Stackup、Board Finish、Solder Mask/Paste、Zone Hatch Offsets、Defaults、Formatting、Text Variables、Constraints、Pre-defined Sizes、Teardrops、Length-tuning Patterns、Net Classes、Custom Rules 與 Violation Severity。Tuning Profiles、Component Classes 與 Embedded Files 目前大多只能看。
  - **和 KiCad 一樣只寫開過的頁**：只開不改 Physical Stackup 也會寫出預設疊層，開過 Pre-defined Sizes 會寫出佔位的第 0 筆。存出的 .kicad_pcb 與 KiCad 逐位元組相同，.kicad_pro 只換改過的路徑，其他文字不動。
  - **疊層**：2／4／6 層的預設疊層與 KiCad 相同；改銅層數會加內層並更新編輯器的層清單；介電層厚度會更新板厚；層可以改名、改類型。
  - **其他**：Text Variables 同時寫進板子的頂層 property；Custom Rules 有行號與語法檢查；Net Classes 可以新增、排序類別並指派樣式，Default 固定在最後；表格裡按 Enter 移到下一列，不會關掉對話框；新的覆銅會使用 Defaults 頁的預設值。
  - **驗證**：在 Chromium 上照 KiCad 錄製的 23 個實驗操作並存檔，22 個與 KiCad 存出的檔逐位元組相同。另一個是 Board Finish：沒開過 Physical Stackup 就改表面處理時，KiCad 會丟掉修改，我們會寫出，這是刻意的差異。對話框大小全部相同。17 頁和 KiCad 截圖並排比對後，修了版面差異：Teardrops 右欄對齊、疊層表欄寬、表格高度、Defaults 尺寸標註區對齊、Zone Hatch Offsets 改成扁平表格並用層顏色、頁面底色。也修了三個只在瀏覽器裡出現的錯誤。
- **2026-12-08**：**15-F2b DRC 對話框、排除與畫布標記**（D15-21）。
  - **對話框**：Inspect › Design Rules Checker 改成 KiCad 的非強制回應對話框：Refill 勾選、齒輪選單（Report All Errors for Each Track、Cross-probe Selected Items、Center on Cross-probe）、四個分頁、Show 篩選與徽章、Save…、Delete Marker／Delete All Markers、執行中的「Tests Running...」進度。點一列選取並置中畫布上的物件，雙擊關閉；方向鍵、Delete；Inspect › Previous／Next Marker、Exclude Marker 也接上。All 勾選、排除後選下一筆等細節照 KiCad 錄影。
  - **排除與嚴重度**：右鍵選單（排除、附註解排除、取消排除、改註解、整類改成警告／錯誤、整類忽略、Edit violation severities...）寫進 `.kicad_pro` 的 drc_exclusions／rule_severities，存檔只換掉改過的鍵。KiCad 存的排除我們讀得到，我們存的 KiCad 也認得（同一筆違規的鍵到 nm 相同）。
  - **畫布標記**：每筆違規在標記位置畫一個標記（錯誤／警告／排除用配色主題的顏色，選取時加框），Appearance › Objects 可開關；點標記會打開對話框並選到那一筆。圖形是自己畫的。
  - **標記位置**：從 KiCad 存出的排除鍵量出每種違規的標記規則（rec-pcb17／18）。間距 45/46、短路 23/23、封裝外框重疊 22/23、懸空 87/87、文字與單一物件類型全部到 nm 相同；絲印板邊 6/11（圓弧）；未連接 38/105（物件先後是 KiCad 的飛線方向）。對不上的排除改用「同類型、同物件」配對並保留原鍵。
  - **報告**：Save… 的 .rpt 與 kicad-cli 同格式（第 3 行依 Show 勾選），每筆的「Rule: …」行照 42 份 kicad-cli 報告歸納，2,800 多筆加進測試答案逐筆比對；違規的先後照 KiCad 最常見的分組順序。.json 同 kicad-cli。
  - **自訂規則編譯失敗**：和 KiCad 一樣不執行，顯示「DRC incomplete: could not compile custom design rules.」與「Show design rules.」連結。
  - **修正**：DRC 的 Web Worker 在瀏覽器的 CSP 下會失敗（Worker 建置沒有套用 clipper 去 eval 的外掛），Chromium 驗證時發現並修好，建置時也加了檢查；對話框選取一列時整個內容會被水平捲走（分頁被長文字撐寬）。
  - **檢查**：tsc 通過；`KICAD_CORPUS_FULL=1` 的 DRC 與 PCB 編輯器測試 117 項通過（42 塊板，加上規則行）；新增 `exclusions.test.ts`、`dru.test.ts`；Chromium 在 microwave 上操作對話框（分頁 24／0／not run／7、徽章 8／16 與 KiCad 相同）、排除兩筆、改嚴重度、刪標記、存檔，console 沒有錯誤。
  - **與 KiCad 不同／還沒做**：同一組（銅箔間距）裡的先後與 KiCad 不同（KiCad 並行檢查，順序非檔案順序）；KiCad 開舊版檔案時的「This file was created by an older version of KiCad…」提示列沒有加——我們存檔不做格式升級，加了會誤導；KiCad 存檔時會補上專案檔的所有預設值，我們不補；齒輪選單的勾選項目我們用 ✓（KiCad 這個主題畫成核取方塊）；Schematic Parity 分頁只有標題；絲印重疊、絲印壓銅、阻焊橋、孤島銅、連線寬度、長度、差動對、函式庫比對還沒做。
- **2026-12-08**：**15-F2a DRC：板邊與封裝外框（第二段的前半）**（D15-19、D15-20）。
  - **新增 5 種檢查**：copper_edge_clearance、silk_edge_clearance、courtyards_overlap、pth_inside_courtyard、npth_inside_courtyard。共 23 種。
  - **規則來源**：範例板的 kicad-cli 結果，加上 6 塊新實驗板（edge 24 格、silk 13 格、silkarc／silkarc2 用 CM5 的實際座標做平移實驗、court／courtd 找重疊門檻）。量到的規則：銅物件對板邊用中心線、要求是 Board Setup 的值、容差 0.0005；絲印的筆畫要真的壓進板邊才報（相切不報）；封裝外框重疊深度 ≥ 0.01 mm 才報、孔落進外框 > 0.005 mm 才報；絲印圓弧對板邊圓弧照 KiCad 的圓弧碰撞方式（端點靠近板邊圓弧中段不報）。
  - **文字外框**：KiCad 的 `~{上劃線}`、`^{上標}`、`_{下標}` 與結尾換行都量過後補進筆畫字型的外框計算（1092 筆對 pcbnew 的實測），覆銅挖空與 DRC 都用這個。
  - **細節修正**：帶鑽孔偏移的焊盤位置改報錨點；板上圓弧的位置取 0.1 µm 圓心；封裝的 Reference／Value 欄位也參與絲印檢查。
  - **檢查**：`drc/drc.test.ts` 42 塊板（23 塊實驗板＋19 塊範例板）在 23 種類型上逐筆比對，與已知差異表一致（42/42）。範例板的板邊與外框類 295 筆，筆數全部相同。
  - **已知差異**：一個物件同時碰到兩段以上的板邊時，KiCad 列出的板邊不一定是最近的那段（推定是它空間索引的走訪順序）；CM5 4 筆、jetson 1 筆、實驗板 edge 2 筆，筆數相同、只差項目裡的板邊是哪一段。
  - **還沒做**：silk_over_copper、silk_overlap、solder_mask_bridge、lib_footprint_issues／mismatch、connection_width、starved_thermal、isolated_copper、長度與差動對、孔距；DRC 對話框、畫布標記、排除與建議修正。
- **2026-12-08**：**15-F1 DRC 引擎（第一段）**（D15-16～D15-18）。
  - **引擎**：`pcb-core/drc/` 取代舊的 `drc.ts`：檢查清單與嚴重度、排除清單、網路類別、`.kicad_dru` 自訂規則（條件式、規則優先序）、Board Setup 約束，報告與 `kicad-cli pcb drc --format json` 同格式（描述、位置、每種類型 199 筆上限）。
  - **已實作的 18 種檢查**：shorting_items、tracks_crossing、clearance、zones_intersect、unconnected_items、track_dangling、via_dangling、annular_width、drill_out_of_range、microvia_drill_out_of_range、holes_co_located、padstack、padstack_invalid、text_height、text_thickness、兩種鏡像文字、footprint_type_mismatch。
  - **規則來源**：只看 KiCad 的輸出。19 塊範例板的 kicad-cli 結果，加上 17 塊實驗板（`zonelab.cjs` 由規格產生，每格一個情境：間距容差、差動對、類別同值、覆寫優先序、無網路的短路、net tie、覆銅重疊、懸空、環寬），必要時用 pcbnew 模組探測載入後的網路。
  - **檢查**：`drc/drc.test.ts` 把 17 塊實驗板與 19 塊範例板在這 18 種類型上逐筆比對（筆數、配對、描述、項目描述、位置），結果與已知差異表完全一致（36/36，含 jetson、vme、CM5 大板）；答案打包在 `fixtures/drc/kicad-drc.json.gz`（`scripts/kicad-oracle/drcoracle.cjs`）。速度（Node、這台 2 核主機）：jetson 約 50 秒、vme-wren 26 秒、CM5 5 秒，其他範例板 1 秒左右；同一台跑 kicad-cli（含容器啟動）是 58、142、6 秒。
  - **與 KiCad 不同、沒驗證的**（細節見 D15-18）：
    - KiCad 載入時的網路傳播沒做（實驗板 short、zsh 多報 3 筆；範例板沒有這種情況）。
    - 走線要配哪個焊盤、unconnected 兩個項目的先後、等長飛線的選擇：KiCad 依它的空間索引與三角化，筆數相同但對象或先後不同（multichannel 5 筆、未佈線版 4 筆）。
    - 圓弧走線的位置、長度偶爾差 0.1 µm；圓弧對覆銅的 actual KiCad 寫得比最近距離大（jetson 46 筆）。
    - TrueType 字的筆畫粗細（tinytapeout 1 筆）。
    - 編輯器的 Inspect › Design Rules Checker 目前只在狀態列顯示違規數，而且在主執行緒跑（jetson 這種大板畫面會停住近一分鐘），之後的 DRC 對話框要改到 worker。
    - **還沒做的類型**：絲印（silk_*）、courtyard、函式庫比對（lib_footprint_*）、板邊間距、阻焊橋、連線寬度、熱焊盤不足、孤立覆銅、長度與差動對調校、孔距。DRC 對話框、畫布上的標記與建議修正也還沒做（下一段）。
- **2026-12-08**：**15-E 覆銅填充**（D15-12～D15-15）。
  - **填充引擎**：`pcb-core/zone-fill.ts` 重寫成照 KiCad 10.0.8 的規則填充：範圍與板框、各種挖空與間距、多邊形化的段數、最小寬度處理、熱焊盤輻條的保留條件、覆銅之間的優先權（同優先權時檔案裡後面的優先）、孤島移除、網格（hatch）、外框修角。結果以 KiCad 的格式寫回 filled_polygon（洞接到外框成一條輪廓）。
  - **規則來源**：只看 KiCad 的輸出。`scripts/kicad-oracle/zonelab.cjs` 由規格產生實驗板，`zonefill.py` 用 pcbnew 模組重新填充，`textbox.py` 量文字外框；17 塊實驗板、298 個覆銅逐格比對歸納。文字挖空用量得的筆畫字型外框（`eda-core/geom/stroke-font.ts`，只有字寬與墨跡範圍，沒有字形資料）。
  - **編輯器**：Edit › Fill All Zones（B）把填充寫進文件、一步可復原；Unfill All Zones（Ctrl+B）刪掉填充。原本只畫在畫面上的舊填充拿掉。
  - **順手修的**：梯形焊盤 rect_delta 的方向（之前左右／上下相反）；斜體文字錯切的軸在基線上方；`barcode.oracle.test.ts` 沒設 kicad-cli 時在收集階段就呼叫它而整檔失敗，改成第一個測試才跑；Clipper2 加 `booleanTree`（外框與各自的洞）。
  - **檢查**：
    - `zone-fill.test.ts`：17 塊實驗板逐 zone 逐層對 KiCad 的面積（整塊 < 0.01%，每格 < 0.1% 且塊數相同；實測整塊最大 0.0016%）；closeup 與 14 塊 KiCad 範例板整塊 < 0.1%（最大 royalblue 0.033%、cm5 0.022%）；寫回的 filled_polygon 與 KiCad 的 XOR < 0.01%。
    - `stroke-font.test.ts`：570 個文字外框量測；`geom.test.ts`：booleanTree。
    - Chromium `pcb15e.cjs`：closeup 按 Ctrl+B 存檔沒有填充、復原後與原檔相同；按 B 後填充面積 115.3828（KiCad 115.3822），填充以外與原檔相同，再復原回到未填充；video 範例板按 B 約 5.7 秒，面積差 0.0012%。
    - 全套 vitest（含範例板）通過；kicad-cli 對照（板子與封裝的 SVG、條碼）24＋15 項通過；`tsc` 通過。
  - **與 KiCad 不同、沒驗證的**：
    - 很小的 zone 殘差較大：royalblue 一個 0.007 mm² 的淚滴 −19%，openair #13／#14（0.13、0.16 mm²）+2.4%／+1.8%。
    - 填充在主執行緒算，大板時畫面停住幾秒；KiCad 有進度對話框。
    - Draft Fill／Unfill Selected Zone(s)（要等右鍵選單）、編輯後自動重新填充、覆銅管理器、合併覆銅還沒做。
    - 網格的 value＝1 上限與 thickness < min_thickness 的規則各只有 2～3 格樣本；輻條保留條件 b、c 由實例歸納，沒有窮舉。
- **2026-12-08**：**15-D2 條碼與表格**（D15-10、D15-11）。
  - **條碼**：新套件 `@webos/barcode`，依標準自行實作 QR、Micro QR、Data Matrix ECC 200、Code 128、Code 39 的編碼器。模式切分、遮罩、尺寸的選法照 kicad-cli 的輸出歸納。`pcb-core/barcode.ts` 算符號、文字與 Knockout 的位置（撐滿 Size、文字在符號下 1 mm、背面先鏡射再旋轉）。Place › Add Barcode 點一下開 Barcode Properties，有即時預覽；E 鍵或雙擊可編輯；旋轉、翻面、Properties 與訊息面板都照錄製。
  - **表格**：`pcb-core/table.ts` 從每一格的四角畫框線、分隔線與文字，旋轉過的格子也一樣。Draw Tables 兩點拉出；欄寬與列數的規則由 7 個錄製樣本歸納，拉的時候面板顯示表格。Table Properties 有依比例排列的格子，Table Cell Properties 有文字、字型、對齊、內距、自動線寬鈕。點格子選到 Table Cell，R、F、Delete、M 作用在整張表格。Properties 的格子欄位可直接修改，包括欄寬與列高（其他格跟著重排）。
  - **畫面與使用體驗**：Barcode、Table、Table Cell 三個對話框的版面照錄製，尺寸差在 5 px 內。選取格子的填色比例從截圖像素量出（層色與背景各半）。Canvas 的多邊形支援挖洞，Knockout 會用到。
  - **錄製**：`rec-pcb11.sh`（條碼 4 種操作與對話框、表格 7 種拉法、文字、旋轉、翻面、面板），`rec-pcb12.sh`（列高 5、兩列、條碼先轉再翻）。
  - **對照工具**：`scripts/kicad-oracle/barcodelab.cjs` 產生條碼實驗板，並從 kicad-cli 的 SVG 還原模組格；205 個符號的 fixture 由它產生，重跑結果相同。
  - **檢查**：
    - `barcode/kicad.test.ts`：205 個符號裡 201 個逐格相同。
    - `barcode.oracle.test.ts`：15 項，與 kicad-cli 的 SVG 比對。
    - `draw.gui.test.ts`：59 項，新增 16 個條碼、表格存檔，都與 KiCad 相同。
    - `table.test.ts`：欄寬、列高重排。
    - Chromium `pcb15d2.cjs`：在 App 裡做出 13 個條碼、表格存檔，都與 KiCad 除 uuid 外相同；全部復原後與原檔相同。
    - 全套 vitest（含 kicad-cli 對照）2045 項通過；`tsc` 通過。
  - **與 KiCad 不同、沒驗證的**：
    - Data Matrix 有 4 個符號內容不同但大小相同，兩者都是合法符號。
    - 表格文字的垂直位置比 KiCad 高 0.056 mm。
    - Knockout 的文字用背景色畫，KiCad 會透出下層。
    - 表格還不能加減欄列、合併格子。
    - 多格表格的翻面、改欄寬後的重排、條碼上下翻面的角度是推定；推定的完整清單在 D15-10、D15-11。
- **2026-12-08**：**15-D 繪圖工具、覆銅與規則區域、標註、屬性對話框**（D15-7～D15-9）。
  - **繪圖**：Place 選單、右側工具列與熱鍵都能畫線、弧、矩形、圓、多邊形、貝茲曲線、文字、文字方塊、覆銅區、規則區域、非銅區、五種標註與點。點擊流程沿用封裝編輯器（兩邊共用 `apps/shared/draw.ts`）；層是作用層，線寬與字型大小取 Board Setup 的層類別預設。存出的格式（欄位順序、預設值、矩形整理、文字方塊最小高度、覆銅的預設與 priority）都照 KiCad 存出的檔。
  - **對話框**：Text、Text Box、Copper Zone、Rule Area、Non Copper Zone、Dimension Properties（含引線與中心標註的版面），畫完後開啟、E 鍵或雙擊也能開。Dimension Properties 的欄寬照 KiCad 的 AT-SPI。
  - **標註**：`pcb-core/dimension.ts` 計算數值格式、文字位置與角度、箭頭與延伸線，畫面與 kicad-cli 的 SVG 一致；標註的旋轉與翻面用 dimlab 板的 9 個 pcbnew 運算驗證。
  - **使用體驗**：照 rec-pcb10 的截圖加上編輯點（方塊／圓、導引線，逐像素量出）、Properties 的層色塊、6 位小數、正交標註的面板順序；在畫布上開的對話框原本拿不到鍵盤焦點，已修正。
  - **錄製**：`rec-pcb9.sh`（每種工具畫一個物件後存檔）、`rec-pcb10.sh`（鎖定、網路、文字變化、多邊形收尾與翻面、Properties 面板截圖、對話框 AT-SPI）。
  - **檢查**：`draw.gui.test.ts` 43 項（46 個 KiCad 存檔）、`board-edit.oracle.test.ts` 80 項；Chromium `pcb15d.cjs` 在 App 裡畫 9 種物件，存檔都與 KiCad 相同，全部刪除後與原檔相同。全套 1856 項通過。
  - **與 KiCad 不同、沒驗證的**：拖曳編輯點改形狀還沒做（只畫）；文字、文字方塊、點、其他標註的編輯點沒錄到所以不畫；板上文字、標註、點的鎖定位置沒錄到，相關欄位唯讀；對話框一列相隔 34 px，KiCad 是 37 px（全域樣式，沒改）；非 90° 倍數旋轉後對齊標註文字差 1 nm（D15-8）。推定的規則列在 D15-7。
  - **延到 15-D2**：表格（Place › Add Table）與條碼（錄製已存好 `table.kicad_pcb`、`barcode.kicad_pcb`）——已完成，見上。
- **2026-12-08**：**15-C 編輯核心**（D15-5、D15-6）。
  - **編輯運算**：`pcb-core/board-edit.ts` 做平移、旋轉、翻面，規則全部從 KiCad 的 pcbnew 模組（當黑箱）存出的檔歸納：座標用整數 nm 與 KiCad 的捨入；封裝子物件用絕對座標快取，連續運算不重複捨入；各類物件的角度範圍、Keep Upright（隨封裝旋轉才折，單獨旋轉文字不折）、翻面時的層、弧、焊盤（鑽孔偏移、倒角、padstack）與鏡射規則；非 90° 倍數的旋轉把矩形改成多邊形。`save-order.ts` 照 KiCad 的存檔順序排序（10 塊亂數板歸納）。closeup、editlab、padlab 三塊板 67 個運算結果全部與 KiCad 逐位元組相同（含焊盤與文字單獨旋轉、平移）。
  - **選取與操作**：`pcb-core/board-select.ts`（點選優先序、封裝凸包、框選的兩種方向、旋轉與翻面中心）與 `apps/pcb-editor`：點選、Shift／Ctrl、框選、Selection Filter、R／Shift+R、F、Delete、M、拖曳移動、Ctrl+Z／Ctrl+Y、Ctrl+A，有修改時標題加 `*`；選取的物件依錄到的比例提亮。Properties（`props.ts`）照錄製排列封裝、文字、焊盤、過孔、走線的欄位，可以就地修改；訊息面板的格式照錄製。
  - **錄製**：`rec-pcb6.sh`、`rec-pcb7.sh`、`rec-pcb8.sh`（closeup 板：點選、框選、旋轉、翻面、刪除、M、改線寬、復原，各步驟存檔）。快速的 xdotool 拖曳 KiCad 不認，改成 20 步的慢拖曳後框選才錄到。
  - **檢查**：`board-select.test.ts` 14 項（11 個 GUI 操作的存檔與 KiCad 除 uuid 外相同）；Chromium `pcb15c.cjs` 在 App 裡做同樣的操作後存檔，12 個與 KiCad 相同，沒改就存逐位元組相同，全部復原後與原檔相同。
  - **與 KiCad 不同、沒驗證的**：拖曳走線在 KiCad 是佈線器的 45° 拖曳（Phase 16），我們是平移；滑鼠拖曳封裝沒有錄到；KiCad 復原後會換封裝欄位的 uuid，我們不換；訊息面板沒有 Routed Length、Copper Area；過孔 `(locked yes)` 的位置、單選走線的翻面軸、Clarify Selection 的時機、提亮比例是推定；Properties 的 Net 不能改；移動中不能旋轉；標註的旋轉、翻面在 15-D。
- **2026-12-08**：**15-B 繪製與框架**（D15-1～D15-4）。
  - **繪製**：`pcb-core/scene.ts` 把板子展開成圖元（封裝沿用封裝編輯器的場景，再加上走線、過孔、覆銅、板上圖形、焊盤編號與網路名稱、飛線），逐層和 `kicad-cli pcb export svg` 比對：closeup 與 6 個變化、10 MB 以下的 14 塊示範板、vme-wren、jetson 全部通過。比對中找到並照做的 KiCad 行為：標題欄文字變數、Keep upright、多行行距 1.61、`remove_unused_layers`（含覆銅蓋到中心、同網路過孔重疊）、縮到沒有面積的錫膏焊盤不畫。
  - **字體大小的順序**：`(size 高 寬)`，先前讀反了；封裝編輯器的 Properties 與寫回一起修正。寬高不同的置中文字原本會偏移（SUPP40 偏 2.4 mm），也修正了。
  - **畫布**：`pcb-core/board-canvas.ts` 用 Canvas 2D 分批畫、只畫看得到的批次；video 板整板重畫 44–58 ms，拖曳與滾輪時先用上一張圖，平移 60 fps、縮放 39–40 fps，pic_programmer 約 58 fps（headless Chromium、軟體繪圖）。
  - **框架**：`apps/pcb-editor` 改寫成 KiCad 的版面：選單、四條工具列（KiCad 寫出的 JSON）、Track／Via／作用層／格點／縮放下拉、Override locks、左邊 Properties、右邊 Appearance（Layers／Objects／Nets）與 Selection Filter、訊息面板、狀態列。和錄製逐項對照後修正：半透明色塊的棋盤格、Objects 滑桿列的高度與預設 60%、網路依跳脫過的名稱排序、Default 類別沒有色塊、格點太密時乘 10 並每 10 條加粗、紙張邊界與圖框、Board Area Shadow、非鍍通孔的青色、原點十字大小、過孔不畫間距外框。原型的存檔、Board Setup、DRC、覆銅填充、手動單線／差分對／過孔、Net Inspector、3D 視窗保留（之後的批次重做）。
  - **錄製**：`rec-pcb3.sh`（closeup 板的近照、存回的檔）、`rec-pcb4.sh`（選取走線、過孔、焊盤時的 Properties 與訊息面板，給 15-C）、`rec-pcb5.sh`（Net／Layer Display Options 展開）。
  - **檢查**：`tsc` 通過；vitest 1697 通過、149 略過；`WEBOS_TEST_KICAD_CLI` 下電路板與封裝的 oracle 24 項通過；Chromium 截圖對照 pic_programmer、video、closeup。測試用的 headless Chromium 裝了 Noto Sans CJK（使用者字型目錄，不需 sudo），之後的截圖中文不再是方塊。**推定、未實測**：Dim 的淡化比例、縮放階層與格點清單、文字小於 1.5 px 不畫、Helvetica 字型、游標十字未做。
- **2026-12-08**：**15-A 盤點與錄製（尚未實作）**。
  - **現況**：`apps/pcb-editor` 是 599 行的原型。它用 Canvas 2D 自己選顏色，沒有 KiCad 的配色、圖層順序與 Appearance 面板。`@webos/pcb-core` 只有 908 行，包含疊層與 `.kicad_dru`、簡化的 DRC、Clipper2 覆銅填充、走線幾何與 DSN／SES。這些都沒有和 KiCad 的輸出比對過，所以 `KICAD10_STATUS.md` §1.9、§1.10 的 🔶 只能當成「有原型」，之後每個批次重新核對。工具列原本是手寫的 15 個按鈕。
  - **可以直接沿用**：封裝編輯器的場景（`fp-editor/scene.ts`）、繪製與選取（已和 15,468 個官方封裝比對）、Properties 面板、Selection Filter、Dock 與 Libraries 面板，以及 eda-core 的 `BoardDoc`、`extract/board.ts`、連通性（Phase 12：18 塊板的飛線數與 kicad-cli 相同）。
  - **錄製**：`rec-pcb.sh` 用 KiCad 10.0.8 開 pic_programmer、video、microwave 三塊示範板，記下主視窗與 Appearance 的 Layers／Objects／Nets 分頁。`rec-pcb2.sh` 記下 Preferences › PCB Editor 的六頁，並讓 KiCad 寫出預設工具列 `kicad10/toolbars/pcbnew-toolbars.json`：TOP_MAIN 41 項、TOP_AUX 13 項、LEFT 23 項、RIGHT 27 項。
  - **錄到的版面**：
    - 上方兩列工具列。第二列有 Track 寬度下拉（`Track: use netclass width`）、自動線寬切換、Via 下拉（`Via: use netclass sizes`）、作用層下拉（`top_layer (PgUp)`）、層對、格點（`0.5000 mm (19.69 mils)`）、縮放（`Zoom 1.24`）、`Override locks` 勾選。
    - 左側：Properties 面板和顯示工具列。
    - 右側：繪圖工具列、Appearance 和 Selection Filter。Selection Filter 有 All items、Locked items、Footprints、Text、Tracks、Vias、Pads、Graphics、Zones、Rule Areas、Dimensions、Other items、Points。
    - Appearance 的 Objects 分頁：Tracks、Vias、Pads、Zones、Filled Shapes、Images 有不透明度滑桿（Zones、Images 預設 60，其餘 100）；另有 Footprints Front／Back、Values、References、Footprint Text、Ratsnest、DRC Warnings／Errors／Exclusions、Anchors、Points、Locked Item Shadow、Colliding Courtyards、Board Area Shadow、Drawing Sheet、Grid。
    - Appearance 的 Nets 分頁：Nets 清單和 Net Classes（Default、POWER）。
    - 下方訊息面板：Pads 247、Vias 6、Track Segments 370、Nets 111、Unrouted 0。
    - 狀態列：Z、X Y、dx dy dist、grid、單位。
  - **批次規劃**（每批 commit 後重新佈署）：
    - **15-B** 繪製與框架：用封裝場景加上走線、過孔、覆銅填充、板框和飛線，畫面和 `kicad-cli pcb export svg` 比對。選單、工具列照錄製的 JSON；Appearance 三個分頁、Selection Filter、Properties、訊息面板、狀態列；平移縮放 ≥ 30 fps。
    - **15-C** 編輯核心：選取、移動、旋轉、翻面、刪除、復原、Properties 可編輯、存檔往返與 KiCad 逐字相同。
    - **15-D** 繪圖工具與覆銅、規則區域的繪製和屬性對話框（完成，見上）；**15-D2** 表格與條碼（完成，見上）。
    - **15-E** 覆銅填充：與 KiCad 的填充面積誤差 < 0.1%（完成，見上）。
    - **15-F** DRC：示範板與 `kicad-cli pcb drc` 比對。
    - **15-G** Board Setup、Net Inspector、teardrop。
    - **15-H** 放置與排列、設計區塊、多通道。
    - **15-I** 手動佈線基本功能：單線、過孔、即時飛線。
- **2026-12-05**：新增 `@webos/pcb-core`（`setup.ts`：實體疊層、設計規則約束、`.kicad_dru` 自訂規則往返；`drc.ts`：線寬／過孔／環寬／間距／Courtyard DRC 與建議修正／排除；`zones.ts`：覆銅統計、Teardrop 尺寸與 Net Inspector）、`kicad-ui/pcbnew.ts`（PCB 編輯器選單與工具列對照）、以及 `apps/pcb-editor`（2D 板面渲染、Appearance 層與透明度／高對比／翻面、Net Inspector、Board Setup、手動單線／過孔放置、DRC 與 3D 檢視視窗）。

## Phase 14：封裝編輯器與 3D 模型管理／預覽 — 進行中

- **2026-12-08**：**符號編輯器開啟時列出預設庫（D14-16）**，這是使用者的要求：「符號編輯器也應該要像 KiCad 一樣打開有預設庫」。開啟時讀全域庫表與專案庫表，把所有庫列在 Libraries 面板。官方庫的符號清單來自索引，開啟符號時才載入庫檔。沒有指定檔案時，標題是 `[no symbol loaded] — Symbol Editor`，不再自動建立空的新庫。Libraries 面板改用封裝編輯器那套已經對過 KiCad 錄製的面板，搬到 `apps/shared/` 共用，有搜尋、齒輪選單、虛擬捲動、雙擊開啟和衍生符號斜體。Chromium 實測：列出 224 個庫；展開 Device 列出 760 個符號；雙擊 R 開成 `Device:R [Read Only Library]`；搜尋後按 Enter 開啟專案庫的符號；右鍵選單正常。符號編輯器的庫樹沒有另外對 KiCad 錄製比對。**3D 模型庫已安裝**：`.env` 設了 `WEBOS_KICAD_LIBS=all`，下載的是 packages3D 10.0.8，共 7,256 個 STEP，下載 663 MB，解開 3.4 GB；KiCad 10 的模型庫只有 STEP，沒有 WRL。`${KICAD10_3DMODEL_DIR}` 的模型，例如 R_0603，在 3D 預覽中顯示得出來，DEPLOY.md 也補上了大小。**主機磁碟仍未擴充**：`/` 是 61 GB，已用 52 GB，剩 6.6 GB；擴充要用 root 執行 `growpart`、`pvresize`、`lvextend -r`。
- **2026-12-08**：**使用者回報的兩個問題**。(1) **原理圖編輯器左側面板不能上下調整大小**（D12A-85）：`Dock` 在同一側相鄰的面板之間加分隔條（拖曳或 ↑ ↓），Selection Filter 上方也能拖（拉高後固定高度，雙擊恢復），比例與高度記在版面設定；原理圖編輯器左側預設寬度改成 KiCad 錄到的 302 px。依 `rec-schpanes.sh` 錄的 KiCad 行為核對，Chromium 實測三個拖曳與重新載入。同時依 `rec-schpanes2.sh`（KiCad 開 complex_hierarchy）把 Schematic Hierarchy 改成樹狀：目前的圖紙粗體、圓點變藍，有子圖紙的列前面有展開箭頭可收合（取代顯示成方框的 emoji 圖示）。(2) **封裝的 3D 模型路徑沒有對應到**（D14-15）：支援 `kicad-embed://` 內嵌模型（自寫 zstd 解壓，語料庫 96 個內嵌檔與 `zstd -d` 逐位元組相同）、gzip 壓縮的模型；解析不了時說明原因（未定義的變數、本機路徑、內嵌檔不存在、官方 3D 模型庫沒安裝）。**目前佈署沒有官方 3D 模型庫**（`.env` 沒設 `WEBOS_KICAD_LIBS=all`，`data/kicad/` 只有 symbols、footprints、template），所以 `${KICAD10_3DMODEL_DIR}`／`${KICAD9_3DMODEL_DIR}` 的模型仍然載不到，使用者決定全部下載（含 WRL），但主機的 `/` 只剩 9.4 GB：虛擬磁碟已擴到 192 GB、分割區 sda3 123.9 GB，LVM 邏輯卷與檔案系統仍是 62 GB，要先擴充（需要 root）。另外 PLAN §1 加第 13 條：每段落 commit 後重新佈署。**Phase 14 驗證補記**：Footprint Checker 瀏覽器測試（`fp14d-ck.cjs`）全部通過，清單與數量徽章與 KiCad 錄製逐字相同；`rec-fpprops.sh` 的 7 個實驗（Clearance Overrides 的三個欄位與錫膏百分比、Metadata、名稱與名稱錯誤）**KiCad 端兩次都沒錄到**（AT-SPI 在開對話框後列不出任何視窗），所以這幾項寫回格式沒有和 KiCad 比對過。

- **2026-12-08**：**14-D 對話框、14-E 精靈與 padstack、14-F 3D 模型（D14-10～D14-14）**：Phase 14 規劃的六個批次都已實作。**14-D**：Pad Properties（四個分頁、層疊示意、預覽；存檔與 KiCad 逐字相同）、Segment／Rectangle／Circle／Arc／Polygon／Curve Properties、文字與欄位屬性、Footprint Properties（六個分頁）、Pad Table、Renumber Pads、Grid Origin、Edit Text & Graphics Properties、Repair Footprint、Cleanup Graphics（cl-pads 的 24 點多邊形逐點相同）、Footprint Checker（非強制回應視窗、標記清單、Show 篩選與數量徽章、畫布標記；八組錄製的清單逐字相同，另以官方庫四個封裝核對型別不符與短路），存檔時焊盤與圖形依 KiCad 的順序（官方庫 15,468 個封裝的存檔文字與原檔相同）。**14-E**：File › Create Footprint… 的 16 個精靈依使用者的決定**只看 KiCad 的輸出、重寫成 TypeScript**（497 組參數的輸出比對，容許 2.5 nm）；Pad Properties 的 padstack 模式 Front/Inner/Back 與 Custom、各層形狀的繪製；Edit Pad as Graphic Shapes／Finish Pad Edit（Ctrl+E）。**14-F**：`(model …)` 的讀寫與 3D Models 分頁（數值格式、Rotation 取負號寫回、路徑變數）、3D 預覽與 3D Viewer、轉檔快取以「路徑＋大小＋修改時間」戳記免讀來源檔（重新載入後快取命中 0.41–0.97 s，皆 < 1 s）、WRL 平面著色不寫法線、大檔上傳改用 Blob。錄製新增 `rec-fpdlg.sh`、`rec-fpdlg2.sh`、`rec-fppad.sh`～`rec-fppad3.sh`、`rec-fpshape.sh`、`rec-fpprops.sh`、`rec-fpptable.sh`、`rec-fpclean.sh`、`rec-fpck.sh`～`rec-fpck3.sh`、`rec-fpstack.sh`、`rec-fpwiz.sh`、`rec-fpwiz2.sh`、`rec-fp3d.sh`（`scripts/kicad10-ui/dialogs/`）。**沒做到／推測（逐項見 D14-10～D14-14）**：STEP 仍受 occt-import-js 預建 WASM 的 2 GiB 上限，約 10 MB 以上轉不了（WRL 93–102 MB 可以）；無頭 Chromium 的軟體 GL（SwiftShader）上傳 102 MB 模型網格時主執行緒最長停 2.66 s（轉檔在 Worker；硬體 GPU 沒量）；3D 畫面上模型旋轉方向未與 KiCad 3D 檢視器比對；ScrollWheel bands = 8 與 KiCad 差到 0.07 mm（KiCad 的輸出外框自交）；Footprint Generators 第 12–16 列的順序、Footprint Checker 的標記順序與畫布位置、courtyard 相接誤差、Exclusions、Cleanup 合併到焊盤時第一個焊盤優先與跳過倒角焊盤、Pad Edit Mode 合回時的連鎖成長、通孔層疊示意的 ends／remove 變體都是推測；KiCad 的右鍵選單只錄到 Pad Edit Mode 一項。**來源註記**：14-B～14-D 的部分註解提到 KiCad 內部的類別與函式名稱（`PCB_IO_KICAD_SEXPR`、`FOOTPRINT::cmp_pads`、`StrNumCmp`、`FOOTPRINT_EDITOR_CONTROL::RepairFootprint`、`PAD_TOOL::EnumeratePads` 等），無法確認撰寫時是否讀過 KiCad 原始碼；這些行為都已用錄製或官方庫比對驗證，是否要以純黑箱的方式重新整理由使用者決定。
- **2026-12-07**：**14-C 函式庫工作流（D14-8、D14-9）**：封裝編輯器左側有 Libraries 面板（搜尋、Best Match／Alphabetical、釘選、虛擬捲動、官方 155 個庫與專案庫並列），庫來源是官方全域庫表（唯讀）、使用者全域庫表與專案 `fp-lib-table`；官方庫的封裝清單讀 Go 在部署時產生的索引（`kicad:/.webos/footprints-index.json`，1.5 萬個封裝不必開檔）。檔案操作照 KiCad 10.0.8 實測：New Footprint（`Untitled`，套用 Footprint Defaults；樹上選了庫列或封裝列時**直接寫進該庫**、重名 `Untitled_1`…）、Save／Save As（Value 只在等於舊名稱時跟著改、名稱欄擋掉 `/ \ : " < >`、已存在問 Overwrite、沒選庫跳 "A library must be specified."、檔名跳脫）、Revert、Save Changes?、Close、New／Add Library（加到全域或專案庫表）、Manage Footprint Libraries、Import／Export、庫內封裝的 Cut／Copy／Paste／Duplicate／Rename／Delete、唯讀庫的錯誤與停用項目。載入庫裡的封裝時補上 KiCad 存檔會加的 uuid 與 Datasheet／Description，重新存檔的結果與 KiCad 逐字相同；官方庫 parse→serialize 與原檔位元組相同（完整 15,468 個全過）。新增 `fp-editor/{library,libraries,newfootprint}.ts`、`apps/footprint-editor/{libpanel,libtree,libdialogs,fpnames}.ts`、`kicad-ui/lib-search.ts`（與符號選擇器共用搜尋規則）、`eda-core` 的 `libUriToPath`（`${KIPRJMOD}`、`${KICAD10_FOOTPRINT_DIR}`），錄製 `rec-fplib.sh`～`rec-fplib7.sh`（七輪）與 `kicad10/dialogs/footprint-editor/` 的選單、右鍵選單、對話框樹。Chromium 實測（開檔、Revert、New Library、Copy／Paste、Pin、庫列 New Footprint、官方庫唯讀、Save As 沒選庫）全部通過。**未完成**：Edit Library Footprint…、Footprint Library Browser、Footprint Properties 對話框（14-D）、Create Footprint 精靈視窗（14-E）、3D 模型管理（14-F）；Dock 把 Libraries 與 Properties 垂直疊放（KiCad 左右並排）；唯讀庫 New Footprint、同庫貼上命名、Cut 語意等細節沒有對 KiCad 錄製（逐項見 D14-8、D14-9）。
- **2026-12-07**：**14-B 編輯核心（D14-3～D14-7）**：封裝編輯器現在能選取（點選、Shift、Ctrl、Ctrl+Shift、框選，Selection Filter 生效）、拖曳移動（只拖已選取的物件、導引線吸附）、旋轉、翻面、鏡射、複製貼上、刪除、復原重做，並有線、矩形、圓、弧、多邊形、焊盤、文字七種繪圖工具；Properties 面板可編輯（每種物件的分組與列照 KiCad 10.0.8）、訊息面板、上／左／右工具列（`kicad10/toolbars/fpedit-toolbars.json`）與三個偏好設定頁（Editing Options、Footprint Defaults、Graphics Defaults）都接上。做法是先在 KiCad 10.0.8（docker `kicad/kicad:10.0.8`）以 xdotool 操作並存檔，錄成 `fp-editor/fixtures/kicad-edit/` 的 244 份封裝（`scripts/kicad10-ui/dialogs/rec-fpedit*.sh` 九輪、`export-fpedit.py` 匯出），再要求本地運算算出同樣的物件；`edit.oracle.test.ts` 49 項與 `controller.draw.test.ts` 51 項逐一對照。量到的規則包括：多選翻面繞原點、鏡射與旋轉繞外框中心吸格點；拖曳只動已選取的物件、20 px 起拖、按下點的 H／V／±45° 導引線在約 35 px 內吸附；Shift 對繪圖沒有作用、Ctrl 是自由游標（矩形變正方形）；弧的掃角吸到 45° 的倍數，第一次跳到 ≥ 90° 的正向角度走另一側。**尚未完成（留待後續批次）**：編輯點拖曳改形狀、Selected 2D Area／Length 訊息、自訂焊盤面積聯集、Line mode 工具列鈕、Magnetic points、Long Click 釐清選取、`incWidth`／`decWidth`／`arcPosture`、偏好設定的 Display Options／Grids／Origins & Axes／Colors／Toolbars／User Layer Names 六頁、Footprint Defaults 套用到 New Footprint（14-C）；吸附門檻 35 px 與 Ctrl 對圓／弧／多邊形的作用沒量到（見 D14-4、D14-5 的「沒量到」）。
- **2026-12-07**：**14-A 畫面與框架（D14-1、D14-2）**：新增 `fp-editor/scene.ts`（焊盤、圖形、文字、文字框、孔、阻焊／錫膏邊距）、`canvas.ts`（Canvas2D 繪製、縮放與視圖換算）、`layers.ts`（層順序與配色）、`appearance.ts`（Layers／Objects、預設層組、命名的 Presets 與 Viewports）、`kicad-ui/board-appearance.ts`（Appearance 面板，PCB 編輯器共用）；`apps/footprint-editor` 重寫成 KiCad 的版面（Properties、Appearance、Selection Filter、訊息面板、格點／縮放／作用層下拉）。幾何以 `kicad-cli fp export svg` 為基準（`scene.oracle.test.ts` 跑完整 15,468 個官方封裝，**全部通過、1 筆已知例外**；過程中修正焊盤鑽孔偏移跟著旋轉、各軸分開的錫膏 ratio、自訂焊盤線寬與多邊形弧、整圓弧、`fp_text_box`）。**未完成**：Zoom to Fit 只是近似（KiCad 的外框規則沒查出）；Presets 內容、格點清單、縮放階層是憑記憶（待錄製）；Selection Filter 勾選框與 Properties 要等 14-B 的編輯引擎；向量字型與倒角焊盤輪廓未做；已知例外 `Astrocast_AST50127-00`（自交多邊形，外框差 0.04 mm，見 D14-1）。
- **2026-12-07**：**盤點與錄製（尚未實作）**：`apps/footprint-editor` 目前只有約 290 行（單一封裝的唯讀式畫布、封裝精靈、Footprint Checker、3D 檢視器視窗），`KICAD10_STATUS.md` §2.7 的 136 列選單中 121 列是 ❌；`eda-core` 已有 `FootprintDoc`／`EdaEditor`（復原、移動、旋轉、鏡射、複製）可直接當編輯引擎，`kicad10/colors/default.json` 已有 PCB 配色（背景 `rgb(0, 16, 35)` 與 KiCad 實際畫面相符）。新增 `scripts/kicad10-ui/dialogs/rec-fp.sh`：把官方函式庫的封裝放進空電路板，在 KiCad 10.0.8 的 PCB 編輯器選取後 `Ctrl+E` 以封裝編輯器開啟並截圖、讀控制項樹（試跑 SOIC-8 成功）。實際畫面的版面：左側 Properties（Basic Properties：Position X／Y；Fields：Reference、Value、Datasheet、Description；Footprint Properties：Library Link、Library Description、Keywords；Attributes：Not in Schematic、Exclude From Position Files、Exclude From Bill of Materials、Do not Populate；Overrides：Exempt From Courtyard Requirement、Clearance Override、Solderpaste Margin Override、Solderpaste Margin Ratio Override、Zone Connection Style）、右側 Appearance（Layers／Objects 分頁、Presets、Viewports）與 Selection Filter（All items、Locked items、Footprints、Text、Tracks、Vias、Pads、Graphics、Zones、Rule Areas、Dimensions、Other items、Points）、上方格點／縮放／作用層三個下拉、畫布上方的資訊列（「Editing REF** from board.  Saving will update the board only.」＋ Open in library）、底部訊息面板（Footprint Name、Library、Pads、Doc、Keywords）。**規劃的批次**：14-A 框架與畫面（Properties／Appearance／Selection Filter／訊息面板、依 KiCad 配色與繪法畫焊盤、圖形、文字、禁區）→ 14-B 編輯核心（選取、移動、旋轉、翻面、複製貼上、復原重做、繪圖工具）→ 14-C 函式庫工作流（Library Tree、`fp-lib-table`、新增／儲存／另存、匯入匯出、官方函式庫 15,468 個封裝往返）→ 14-D 對話框（Pad Properties、Footprint Properties、Pad Table、Footprint Checker、Cleanup Graphics）→ 14-E 封裝精靈與 padstack、自訂焊盤 → 14-F 3D 模型管理與預覽（100 MB STEP 不凍結、快取 < 1 s）。
- **2026-12-05**：新增 `@webos/fp-editor`（IPC-7351 封裝精靈：`wizardChip` 0402–2512、`wizardSoic`、`wizardQuad` QFP/QFN、`wizardBga`、`wizardDipOrHeader`；`padstack.ts`：Padstack、Net Tie 焊盤組、`jumper_pad_groups`、內層／私有層判斷、自動 Courtyard、`checkFootprint`、`diffFootprint`）、`kicad-ui/fpedit.ts`（封裝編輯器選單與工具列）、以及 `apps/footprint-editor`（2D 焊盤／圖形／Courtyard 畫布、IPC-7351 精靈對話框、Footprint Checker、`@webos/model3d` 3D 檢視器視窗）。

## Phase 13B：原理圖與符號編輯器對齊 KiCad 10 — 進行中

- **2026-12-07**：**ERC 補上六條規則，用合成原理圖對照 kicad-cli**（D12A-84）：`missing_input_pin`、`missing_bidi_pin`、`missing_power_pin`、`stacked_pin_name`、`ground_pin_not_ground`、`undefined_netclass`，另修正指令標籤在導線端點被當成沒接上、隱藏電源腳位孤立時漏報 `pin_not_connected`。新增 `sch-tools/fixtures/erc/` 31 個只觸發單一情境的 `.kicad_sch` 與 `erc-synthetic.oracle.test.ts`（31／31 一致，需要 `WEBOS_TEST_KICAD_CLI`）；12 個官方專案的 ERC 比對維持全部一致。**未完成**：bus 類規則、`conflicting_netclasses`、`extra_units`、`unit_value_mismatch`、`simulation_model_issue`、`lib_symbol_mismatch`（細節與原因見 D12A-84）；同 net 多支同型別腳位時 KiCad 選哪一支取決於內部指標順序，合成測試不比對。
- **2026-12-07**：**偏好設定的原理圖與符號編輯器頁面從任何 KiCad 程式都能用**（D12A-83）：先前這些頁只註冊在各自的編輯器，從專案管理員、封裝編輯器、PCB 編輯器開 Preferences 時 `Schematic Editor` 底下全灰、點不開。新增 `sharedEditorPages(settings)` 當底（各程式自己的頁面取代同名頁），Chromium 實測五個程式都能點開 11 個頁，並確認在專案管理員改的設定原理圖編輯器讀得到。**未做**：Data Sources、Simulator 頁；封裝編輯器與 PCB 編輯器自己的頁面（Phase 14／15）。
- **2026-12-07**：**KiCad 格式網表（`kicadsexpr`、`kicadxml`）與 kicad-cli 比對**（D12A-82）：新增 `sch-tools/netlist-kicad.ts`（標題欄、欄位、屬性、libsource、units、libparts、libraries、網路類別、`+no_connect`），取代舊的簡化版；12 個官方示範專案 × 2 格式 24 項與 kicad-cli 比對全過（正規化多單元 `tstamps` 與堆疊腳位順序，video 的網路 `code` 偏移與 multichannel 的 `Field42` 只在該專案放寬並明列為未查明）。實測抓到的規則：S-expr 版不列 `on_board no` 的符號與其網路節點但 libparts 仍保留；「不連接」標記只標連線上唯一的元件腳位（連線引擎對應修正，ERC 與其他網表共用）。匯出對話框多了 KiCad XML 並傳入專案 `sym-lib-table`（Chromium 實測：兩種檔案與 kicad-cli 輸出逐字相同）。檢查：`tsc` 通過、eda-core 與 sch-tools 全部測試通過、舊四種格式 oracle 測試仍全過。**未做**：SPICE／SPICEMODEL。
- **2026-12-07**：**網表 OrcadPCB2、CADSTAR、PADS、Allegro 與 kicad-cli 逐字比對**（D12A-81）：新增 `sch-tools/netlist-formats.ts`，格式、順序、空白與換行規則全部取自 kicad-cli 10.0.8 在 12 個官方示範專案上的輸出；`netlist-formats.oracle.test.ts` 現場執行 kicad-cli 比對，48 項中 45 項完全相同，其餘 3 項（Allegro `$PACKAGES` 在 kit-dev-coldfire、One-Air-Max、CM5_MINIMA_3 少列同名元件）規則沒查明、測試明列。匯出對話框多了格式選單（Chromium 實測：四種格式匯出的檔案與 kicad-cli 輸出相同；實測時抓到並修正瀏覽器沒有 `Buffer`，加了不依賴 Node 全域物件的單元測試）。順帶把 `designConnectivity` 拆到 `design-connectivity.ts`（避免循環引用）、oracle 測試共用的輔助函式拆到 `oracle-util.ts`。檢查：`tsc` 通過、sch-tools 全部測試通過。**未做**：KiCad XML、SPICE／SPICEMODEL、S-expr 的標題欄／欄位／libparts／libraries。
- **2026-12-07**：**規則區域（rule_area）完整功能**（D12A-78）：Place › Draw Rule Areas 工具、選取（點選、框選、Selection Filter）、頂點與邊中點編輯、Rule Area Properties 對話框、Properties 面板與訊息面板、移動／旋轉／鏡射／刪除／復原，存檔與 KiCad 10.0.8 的 `rule_area` 逐項相同。驗證時額外發現並修正兩個既有問題：(1) **畫布從不畫虛線**（D12A-79）：改用 `kicad-cli sch export svg` 實測的 dash 樣式（11w／4w、dot 0.2w／4w），SVG／PDF 輸出也改成同一組實測值；(2) **單一導線、折線、矩形等旋轉會繞頁面原點轉出頁面**（D12A-80）：以兩輪 KiCad 實測（`rec-rotate.sh`、`rec-rotate2.sh`）修正單一／多個物件的旋轉與鏡射樞紐（導線繞終點、圖形繞外框中心的半格、鏡射繞位置），矩形與弧的存檔正規化也對齊。檢查：`tsc` 通過；vitest 新增 `rule-area.test.ts`、`dash.test.ts`、`rotate-pivot.test.ts`（34 項，與 KiCad 存檔座標逐一相同）。Chromium 實測（選單開工具→畫→封閉→選取→對話框→移動→旋轉→鏡射→存檔→刪除→復原，無 console 錯誤）。**未做**：規則區域對 ERC／DNP／BOM 的實際作用；有 `at` 的物件（文字方塊、Bezier 等）的旋轉樞紐沒有錄製。
- **2026-12-05**：新增 `sch-tools/variants.ts`（`VariantManager` 設計變體覆寫與解析）、`sch-tools/groups.ts`（KiCad 10 原理圖群組 S-expr 往返、跳線腳位組 `jumperPeers`、匯流排展開 `expandBusMembers`、匯流排別名與網路類別比對）、`sch-tools/exports.ts`（擴充 `orcadpcb2`／`cadstar`／`spice` 網表格式）、`sym-editor/pinlist.ts`（`exportPinsCsv` 腳位表 CSV 匯出與往返測試）。`sch-tools`＋`sym-editor` 8 個測試檔 82 個測試與 `tsc` 通過；畫布互動 UI 與 `kicad-cli` 差分驗收待續。

## Phase 12A：KiCad 介面框架與專案管理器（v3）— 進行中（PLAN 列的驗收條件已通過；範圍內尚有未做項目）

v3 需求（完整 KiCad 10、介面與快捷鍵一致）見 [KICAD10_PARITY.md](./KICAD10_PARITY.md)；盤點見 [MIGRATION.md](./MIGRATION.md)「v3 盤點」；決策 D12A-1～。功能與選單項目的狀態見 [KICAD10_STATUS.md](./KICAD10_STATUS.md)。

**驗收（2026-12-04 收尾）**：PLAN 的 12A 驗收條件全部通過——PARITY §3.4（逐列、KiCad 匯出的自訂 `user.hotkeys` 往返、Chromium＋Firefox 實測）、原理圖與符號編輯器的選單樹與工具列和 `kicad10/` 一致、專案管理器開啟 demo 專案並啟動原理圖與符號編輯器。PARITY §5 的共同條件：第 1 項**未達成**（`KICAD10_STATUS.md` §1.1–1.4 的 12A 項目：2026-12-04 收尾時 ✅ 13、🔶 21、❌ 21、🚫 2；2026-12-05 補完視窗標題、EDA 全螢幕、快捷鍵設定頁後 ✅ 16、🔶 22、❌ 17、🚫 2；新增游標一列後 🔶 23；2026-12-05 對話框框架改為 🔶 後重新計算為 ✅ 16、🔶 23、❌ 16、🚫 2），第 3 項的並排截圖待使用者確認（WebOS 沒有深色主題，只有淺色一組），第 4、5 項由 13B 起各 Phase 處理（12A 沒有新的檔案格式或輸出）。

| 項目 | 狀態 |
|---|---|
| KiCad 10.0.8 實際動作清單 | ✅ 以 Xvfb 執行 KiCad GUI 取得 `user.hotkeys`（864 個動作），存為 `web/packages/kicad-ui/kicad10/default.hotkeys`（D12A-1） |
| `Shortcuts` 擴充（範圍、第二鍵、KiCad 鍵名與符號鍵、Ctrl＝Cmd、`user.hotkeys` 匯入匯出、保留鍵替代鍵） | ✅ 測試：KiCad 預設檔匯入後匯出逐位元組相同；手冊表格 239 個鍵都在 KiCad 預設中（Close／Quit 除外，D12A-2）；「保留」欄與 `BROWSER_RESERVED` 一致且每個保留鍵都有替代鍵；範圍分派與 Shift 符號鍵。`settings` 41 個測試、前端全部 855 個測試、`tsc` 通過 |
| 選單樹記錄（`web/packages/kicad-ui/kicad10/`） | ✅ `scripts/kicad10-ui/record.sh` 以 Xvfb＋AT-SPI 從 KiCad 10.0.8 自動讀出 13 個視窗的完整選單樹（專案管理器、原理圖、符號編輯器、模擬器、符號瀏覽器、PCB、封裝編輯器、3D 檢視器、封裝瀏覽器、GerbView、圖框編輯器、圖片轉換器、計算機），可重複執行（D12A-6） |
| 工具列、右鍵選單、面板、對話框記錄 | 🔶 工具列已記錄（原理圖、符號編輯器，D12A-11）；原理圖 14 種物件的右鍵選單已記錄（D12A-20）；面板、對話框與其他編輯器的右鍵選單在各 Phase 開工時記錄 |
| 瀏覽器實測保留鍵／攔截鍵 | ✅ 2026-12-04（D12A-30）：`scripts/e2e/kicad-hotkeys.cjs`；Chromium 147、Firefox 148 各通過編輯器實測 64／64（原理圖 38、符號編輯器 26 列：送達、攔下、觸發該動作、沒有瀏覽器副作用）與按鍵實測 48／48；結果回寫 `KICAD10_HOTKEYS.md` §5（含 headless 的限制） |
| 快捷鍵逐列驗收（PARITY §3.4） | ✅ 2026-12-04（D12A-28、D12A-29）：`KICAD10_HOTKEYS.md` 加上動作名稱欄，239 列逐列比對動作、預設鍵、範圍，並在原理圖與符號編輯器中實際分派；KiCad 10.0.8 自己寫出的自訂 `user.hotkeys`（`kicad10/custom.hotkeys`）匯入匯出逐位元組相同；Close（Ctrl+W）／Quit（Ctrl+Q）改為真正分派的固定鍵，替代鍵 Ctrl+Alt+W／Ctrl+Alt+Q |
| `docs/KICAD10_STATUS.md`（PARITY §5） | ✅ 2026-12-04（D12A-31）：§1 功能 150 列（人工）、§2 選單項目約 1,300 列（`status.test.ts` 產生並守住同步） |
| 與 KiCad 10.0.8 並排截圖（PARITY §5 第 3 項） | 🔶 2026-12-04（D12A-32）：原理圖與符號編輯器各一組，待使用者確認；比對中修正 Zoom to Fit（整張圖紙）、Hierarchy Navigator 的項目格式、符號編輯器預設單位 mils |
| `@webos/kicad-ui` 第一步：選單列＋動作系統 | ✅ `ActionManager`（以 KiCad 動作名稱登錄全部預設鍵，App 只接上已實作的動作；未實作的鍵仍被吃掉並提示「尚未支援」；Esc／Ctrl+Q／Ctrl+W 為固定鍵）、`MenuBar`（選單樹直接來自 `kicad10/*.md`，未實作項目顯示但停用；子選單、勾選、快捷鍵欄、方向鍵操作）、原理圖選單的「路徑 → 動作」對照（測試保證路徑與動作名稱都真實存在，且選單上顯示的鍵與 KiCad 預設鍵一致）。8 個測試 |
| 原理圖編輯器改用 KiCad 選單與快捷鍵（R10 部分） | ✅ 上方加入 KiCad 10 的完整選單列；手寫的按鍵處理改為 KiCad 動作（`Ctrl+L` 全域標籤、`G` 改為 KiCad 的拖曳〔尚未支援〕、`Home` 縮放到全部、`F1`／`F2` 在游標處縮放、`X`／`Y` 依 KiCad 語意左右／上下鏡射、`Shift+R` 順時針旋轉、`PgUp`／`PgDn` 換頁、`End` 完成、`Ctrl+F` 搜尋…）；工具列按鈕執行同一個動作並顯示目前的鍵；移除空白鍵拖曳平移（KiCad 的 Space＝相對原點；平移用中鍵／右鍵）。已部署 |
| KiCad 工具列與自繪圖示 | ✅ 取得 KiCad 10.0.8 原理圖與符號編輯器的預設工具列（`kicad10/toolbars/*.json`，KiCad 自己寫出，含動作名稱；D12A-11）；`Toolbar` 元件（按鈕、分隔線、群組〔顯示最後使用的項目、右下角三角形展開〕、控制項、勾選與停用狀態、提示「名稱 (鍵)」）；自繪 SVG 圖示 80 個，涵蓋原理圖三條工具列的全部動作（D12A-12）。測試：工具列中的動作都存在於 KiCad 動作清單、每個都有自繪圖示且標記合法（無 style 屬性） |
| 原理圖編輯器改用 KiCad 版面 | ✅ 選單列 → 上方主工具列 → 〔左側面板（屬性／ERC、階層、工具參數）｜左工具列｜畫布｜右工具列〕→ 狀態列（Z、X／Y、單位）；舊的中文工具列移除。新實作的動作：顯示格點（原本的格點被白紙蓋住，已修正）、單位 in／mils／mm（預設 mils，與 KiCad 原理圖相同；`Ctrl+U` 切換）、三種十字游標、顯示／隱藏階層與屬性面板、矩形選取。瀏覽器實測（真 Gateway、CSP）：工具切換、群組展開、單位、面板切換、提示文字都正確，0 個 console 錯誤與 CSP 違規。已部署 |
| KiCad 專案管理器（桌面單一入口） | ✅ 2026-12-04（D12A-14、D12A-15）：`.kicad_pro` 開啟整個專案；原理圖／符號編輯器與檢視器不再列在桌面；檢視器只剩 PCB。已部署，以臨時實例＋Chromium 驗證專案頁與雙擊進入子圖 |
| 原理圖文字方向與位置、進入階層圖紙 | ✅ 2026-12-04（D12A-16、D12A-17）：6 個 demo 專案與 kicad-cli 比對，方向不符只剩 1 處；雙擊圖紙進入子圖、Alt+Back／Alt+←→ 導覽 |
| 符號編輯器遷移到 KiCad 框架、可停靠面板 | ✅ 2026-12-04（D12A-18、D12A-19）：選單、三條工具列、KiCad 快捷鍵；Pin Table／Symbol Checker 對話框；Libraries／Properties 與原理圖的 Properties／Hierarchy Navigator 都是可停靠面板。以臨時實例＋Chromium 驗證（P／W／Esc、工具列、Edit → Pin Table、面板移動／關閉／重開、雙擊進入子圖），0 個 console 錯誤 |
| 原理圖右鍵選單 | ✅ 2026-12-04（D12A-20～D12A-24）：內容與 KiCad 10.0.8 的記錄相同（多選取交集）；Symbol Unit（切換／放置其他單元）、Body Style、Attributes（Exclude from Simulation／BOM／Board／Position Files、DNP）、Properties 對話框、Edit Main Fields、Show Datasheet、Change To（標籤與文字互換）、Break（截斷導線）、Align Items to Grid、Duplicate、Cut／Copy／Paste（KiCad 剪貼簿格式）、Enter Sheet、Sync Selected Sheet Pins、Edit Sheet Page Number、Zoom 與 Grid 子選單；Move（M）／Drag（G）改為 KiCad 的黏著移動；右鍵拖曳平移。以臨時實例＋Chromium 驗證（符號、導線、標籤、圖紙、空白處），0 個 console 錯誤。尚未支援的項目顯示但停用（見 D12A-21） |
| 部署時自動下載 KiCad 官方函式庫 | ✅ 2026-12-04（D12A-25、D12A-26）：`kicad-libs`（compose 一次性服務）下載 10.0.8 的符號與封裝庫到 `data/kicad/`（約 25 秒；與 KiCad 安裝的檔案逐位元組相同），唯讀的 `kicad:` 磁碟；原理圖的符號選擇器以索引搜尋 224 個庫、2.3 萬個符號，選用時才載入；放置的官方符號存檔後 kicad-cli 可讀。`WEBOS_KICAD_LIBS=all` 另含 3D 模型、`none` 關閉 |
| 原理圖 Ctrl+S 不存檔 | ✅ 2026-12-04 修正（D12A-27）：模擬器的 Save Workbook 蓋掉了 Save |
| 繁中選單 | ❌ 不做（使用者決定，D12A-10） |
| 視窗標題（PARITY §2.1） | ✅ 2026-12-04（D12A-33）：專案管理器、原理圖、符號編輯器的標題格式由 KiCad 10.0.8 實際讀出（`scripts/kicad10-ui/titles.sh` → `kicad10/titles.tsv`），`title.test.ts` 逐一比對 |
| EDA 全螢幕＋Keyboard Lock（PARITY §3.3 第 1 項） | ✅ 2026-12-04（D12A-34）：標題列 ⛶、視窗選單、第一次提示；新的 SDK 事件 `window`。`scripts/e2e/kicad-realkeys.cjs` 以 xdotool 真實按鍵：Chromium 一般 39/39、對照 2/2、全螢幕 5/5；Firefox 39/39、2/2、3/3 |
| 快捷鍵設定頁、`Ctrl+F1` 快捷鍵清單（PARITY §3.2） | ✅ 2026-12-05（D12A-35）：Preferences（Ctrl+,）與 Help → List Hotkeys；864 個動作的區段、名稱、說明與右鍵選單取自 KiCad 10.0.8（`scripts/kicad10-ui/actions.sh`）；Set Hotkey、衝突提示、Undo／Reset、Import Hotkeys...；自訂值存在使用者設定，原理圖與符號編輯器立即套用。以臨時實例＋Chromium 驗證兩個編輯器（含匯入與取消），其他偏好設定頁標示尚未支援 |
| Properties 面板照 KiCad、黑色游標十字 | ✅ 2026-12-05（D12A-36～D12A-40）：原理圖與符號編輯器的 Properties 面板依 KiCad 10.0.8 截圖（`kicad10/panels/properties.md`）重做，可就地修改、多選 `<...>`；放置標籤／文字／圖紙／電源符號時開對話框；ERC 改為非強制回應視窗；符號編輯器的舊側欄移到 File → Symbol Properties；游標十字改為黑色。以臨時實例＋Chromium 驗證兩個編輯器。未做：原理圖的文字框／矩形／圖片／表格的列、符號編輯器的 Corner Radius 與 Private 修改、欄位選取時的列 |
| KiCad 對話框框架（PARITY §2.3）、原理圖屬性對話框 | ✅ 2026-12-05（D12A-41～D12A-43）：從 KiCad 10.0.8 以 AT-SPI 錄下原理圖 19 種選取的對話框與行為（`kicad10/dialogs/`）；共用框架 `kicad-ui/dialog.ts`：KiCad 的按鈕列與鍵盤（Enter＝OK、Esc）、數值欄位算式與單位（29 種輸入與 KiCad 相同）、多選 `-- leave unchanged --`、【v10】對話框內 Ctrl+Z／Ctrl+Y；原理圖的 E／Properties… 改為 KiCad 的 Wire & Bus、Junction、Line、Graphic、Label（四種）、Text／Text Box、Sheet、Symbol Properties；放置標籤與文字開同一個對話框，放置與對話框是一個復原步驟。以臨時實例＋Chromium 驗證（算式、對話框內復原、OK 後一次 Ctrl+Z 還原、放置的 OK／Cancel）。未做：符號編輯器與其他 App 的對話框、Symbol Properties 的 Pin Functions／Embedded Files 分頁等（D12A-42） |
| 符號編輯器的 KiCad 對話框、函式庫樹右鍵選單 | ✅ 2026-12-05（D12A-44）：從 KiCad 10.0.8 錄下符號編輯器的對話框與函式庫樹右鍵選單（`kicad10/dialogs/symbol-editor/`）；E／雙擊開 Pin Properties（含預覽與替代功能表）、Graphic Properties、Text／Text Box Properties，沒有選取時開 Library Symbol Properties（四個分頁）；放置腳位與文字開同一個對話框，OK 才放置、一個復原步驟；符號的複製、更名、衍生、刪除、Cut／Copy／Paste 改在函式庫樹右鍵選單。以 Chromium 驗證（WebOS 外開啟範例符號）。未做：Embedded Files、Custom body styles、跳線腳位組、欄位對話框 |
| VFS 檔案對話框（PARITY §6） | ✅ 2026-12-05（D12A-45）：從 KiCad 10.0.8 錄下 GTK 檔案選擇器（`kicad10/dialogs/file/`），做成 `kicad-ui/file-dialog.ts`（Places、路徑列、可排序清單、Ctrl+L 位置欄、Create Folder、檔案類型、覆寫確認）；符號編輯器 New／Add／Save Library As、原理圖 File → Open／Save As、加入符號庫改用，不再以文字框輸入路徑。以 Chromium 驗證（WebOS 外的記憶體磁碟區）。未做：Recent、搜尋、Save As 的 Copy all／Do not copy subsheets |
| 原理圖：Choose Symbol 對話框、View 顯示開關 | ✅ 2026-12-05（D12A-46、D12A-47）：從 KiCad 10.0.8 錄下 Choose Symbol／Choose Power Symbol（`kicad10/dialogs/chooser/`），照版面重做：函式庫樹（Recently Used、Already Placed、單元、衍生符號斜體）、搜尋與 Best Match 排序、齒輪選單、符號預覽、詳細資訊與欄位表、Place repeated copies／Place all units 的放置流程；View 選單的 Show Hidden Pins／Fields、Directive Labels、ERC Errors／Warnings／Exclusions，Zoom to Selected Objects、Zoom to Selection Area，Inspect → Previous／Next Marker。以 Chromium 驗證。未做：封裝預覽、模擬相關的顯示開關、Pin Alternate Icons |
| 原理圖：圖形繪製（Place 選單） | ✅ 2026-12-05（D12A-48）：從 KiCad 10.0.8 錄下各繪圖工具的點擊流程與檔案格式（`kicad10/dialogs/draw/`），實作 Draw Lines、Rectangles、Circles、Arcs、Bezier Curve、Text Boxes、Tables（含 Table Properties 對話框）、Place Images，畫布預覽、選取、移動、復原；雙擊物件開屬性對話框。以 Chromium 驗證。未做：Image Properties、表格合併儲存格與調整欄寬、表格／圖片旋轉 |
| 12A 收尾（專案管理器選單與工具列、共用畫布操作、主題／備份／頁面模型） | ✅ 2026-12-05：`apps/kicad-project` 接入 KiCad 選單列／工具列／`File → Open Recent` 動態子選單／範本新建專案／ZIP 封存與解封存／`.kicad_prl` 讀寫／Preferences 與 List Hotkeys；`kicad-ui/canvas-ops.ts` + `apps/schematic` 接入左→右包含／右→左相交框選、套索選取、測量工具（`Ctrl+Shift+M`）、相對原點（`Space`）／極座標、快速格點／覆寫／原點；`kicad-ui` 新增 `color-theme.ts`、`toolbar-custom.ts`、`page-setup.ts`、`backup.ts` 與測試，並更新 `KICAD10_STATUS.md` |
| 12A 補完（2026-12-06，D12A-53～D12A-77） | 🔶 進行中：頁面設定與文字變數、庫表管理對話框（符號／封裝／設計區塊）、Paste Special、Schematic Setup 樹（Text Variables、Embedded Files 的列出／刪除）、Ins 重複放置、工具中復原、點編輯器、與 KiCad 桌面版互通的剪貼簿（雙向以真實 KiCad 驗證）、左→右／右→左框選、專案管理器的 Configure Paths／Help 連結／Edit Local File、Preferences › Grids、原理圖與頁面設定的圖框檔瀏覽按鈕、符號編輯器的剪下複製貼上（與 KiCad 互通）與點編輯器（拖曳把手、貼在邊上的腳位跟著動）、符號編輯器的 Display Options／Editing Options／Toolbars（自訂工具列）／Colors 頁與其效果、色彩主題與選取外暈、深色主題（殼層與 KiCad 相關 App）（格點樣式、吸附、線段模式、弧編輯模式、折線中點插入、預設腳位尺寸、Insert 重複腳位）。每項都先錄 KiCad 10.0.8 的實際畫面再實作，並在 Chromium 驗證；VFS 檔案對話框的 Recent／Trash／搜尋與 Save As 三種子圖選項、圖片的屬性面板與 Image Properties 對話框（Scale 檢查逐值對照 KiCad）、表格儲存格的選取／合併／增刪列欄／拖曳欄寬／Export CSV／Table Cell Properties（逐格對照 KiCad 存出的檔案）、偏好設定的 Common 與 Maintenance 頁（工具列圖示大小、圖示主題、交替列色、File history size）、可拖出標題列的浮動面板（移動、調整大小、重載還原、雙擊／拖到邊緣放回）、Net Navigator 面板（網路／圖紙／物件樹、過濾、Find in Net Navigator）、Field Name Templates 頁（Symbol Properties 加入範本欄位；新欄位預設名稱 `Field`＋欄位數）、Colors 頁四個畫法項目（DNP 標記變暗與 X、規則區域顯示、拖曳時的網路碰撞圓圈；Hovered 沒有可重現的情境所以沒畫）；測試 1294 通過。**不能做**：內嵌檔案新增／匯出（checksum 演算法未能重現）、滑鼠 warp、PCB 端 cross-probing（Phase 15）、專案 Git／Local History（Phase 21）、筆畫字型（授權待確認）、Set Language（沒有翻譯資源）。本地 commit 尚未 push |

## v2 遷移（CHANGES.md）— 部分完成

詳細盤點見 [MIGRATION.md](./MIGRATION.md)。範圍經使用者確認：先做 Phase 3A 最小可用版與 R1，再做 Phase 10、11。

| 項目 | 狀態 |
|---|---|
| R1 manifest 基礎 | ✅ `services/`、`service.schema.json`（與 Go 結構以測試同步）、`service-manager validate`、`make build-manager`／`validate-manifests`、5 個服務的 `service.yaml` |
| R2 / Phase 3A | ✅ 2026-12-04 完成（DR-10～DR-13）：process（含 systemd transient scope 硬上限，無 systemd 時退回 RSS 取樣）、docker（Engine API、容器加固）、remote（unix／https／loopback http）、systemd（既有 unit）四種驅動。docker 與 systemd 以真實 Docker 29／使用者 systemd 255 測試通過（`WEBOS_TEST_DOCKER=1`、`WEBOS_TEST_SYSTEMD=1`）；⏳ RPi4 實測（R8） |
| R3 Gateway 經 ServiceClient、R4 任務持有 lease、R5 sys／term on_demand | ✅ 2026-12-04（DR-4～DR-7）。Go 全部測試（含 `-race`）、`smoke-fs`／`smoke-jobs`／`smoke-sys-term`（三支腳本改為經 service-manager 啟動服務）通過；已部署 |
| R6 | ✅ 見 Phase 10 |
| R8 | 🔶 RPi4 實測未做 |
| R7 服務管理員 App | ✅ 2026-12-04（DR-8、DR-9）：`apps/services`（僅 admin）＋Gateway 管理端點＋設定保存；瀏覽器實測通過；已部署 |
| R9 | 無需處理（沒有已開始的原生編輯器程式碼） |

**本機部署（2026-11-01 起改為 Docker Compose）**：`webos-gateway.service` 與 `webos-manager.service` 已停用（`systemctl --user disable`），改由 `docker compose up -d` 執行 `gateway` 與 `manager` 兩個容器（映像基底 `kicad/kicad:10.0.8`，資料目錄仍是 `./data`，帳號與檔案完整保留）。`.env` 為本機專用（已列入 .gitignore）：`WEBOS_BIND=0.0.0.0`、`WEBOS_GATEWAY_TRUST_PROXY=true`、`WEBOS_GATEWAY_TRUST_PROXY_CIDRS=172.30.0.1`（主機上的 cloudflared 從 Docker 橋接閘道位址連入）。舊的 `~/.config/webos/config.yaml` 與 systemd drop-in 已不再使用，可刪除。

**下一步**（2026-12-06 更新）：12A 剩餘項目依「可獨立完成／被後續 Phase 擋住」分組，見 `KICAD10_STATUS.md` §1 的 🔶／❌ 與 D12A-58；可自訂工具列設定頁、符號編輯器偏好頁已完成（D12A-60）；Colors 頁、色彩主題與深色主題已完成（D12A-61、62）；接著做符號編輯器的複製貼上／工具中復原／點編輯器，再回到下列順序。

**（2026-12-05 的順序）**：Phase 12A、13B、14、15、16 同時開著，先停止擴充新功能，依 PLAN 的順序逐一收尾：(1) 使用者確認 12A 並排截圖，並決定 12A 剩餘項目現在補或併入 13B；(2) 13B 驗收（ERC 與網表的 `kicad-cli` 差分、變體／群組／跳線的 UI 與往返、瀏覽器實測）；(3) 之後依序 14、15、16。Phase 19／20 尚未開始；v2 補修只剩 R8 的 RPi4 實測（需要硬體）。

## Phase 12：eda-core（格式與資料模型）— 已完成（有已知缺口）

套件 `web/packages/eda-core`（`@webos/eda-core`，用法見該目錄 README.md）：純 TypeScript、無 DOM 依賴；S-expression 解析／序列化（保留順序與未知欄位）、`.kicad_sch`／`.kicad_sym`／`.kicad_mod`／`.kicad_pcb`／`.kicad_pro`／lib table／網表的讀寫、可從頭建立與編輯的文件模型（`EdaEditor`，可復原）、唯讀的幾何萃取、原理圖與 PCB 連通性引擎、Worker 任務與客戶端。設計決策見 DECISIONS.md「Phase 12」（D12-1～12）。

### 驗收結果（官方 KiCad 10.0.8 語料；細節與數字見 DECISIONS.md）
| 項目 | 結果 |
|---|---|
| 官方符號庫／封裝庫／demo 專案往返無差異 | ✅ 16,196 個檔案（640 MB）：token 樹 **100% 相同**；位元組一致 94.7%（電路板）～99.9%（封裝）。不一致的 34 個檔案是舊版單行檔頭或第三方／手工排版；唯一的解析錯誤是上游語料本身壞掉的檔案（真的 kicad-cli 也開不了） |
| 輸出檔經真 `kicad-cli` 開啟並匯出 | ✅ 往返後的符號庫／封裝／原理圖／電路板，以及從頭建立的文件（22 個 oracle 測試） |
| 解析 10 MB `.kicad_pcb` < 2 秒（Worker） | ✅（推算）：語料中沒有 10 MB 的板；5.8 MB 約 0.12–0.35 s、69.6 MB 約 2.3–2.9 s（Node `worker_threads`），線性推算 10 MB 約 0.3–0.5 s。**未在真實瀏覽器量測** |
| 原理圖連通性與 kicad-cli 網表一致 | ✅ 34 個專案、5,319 個網路：腳位歸屬與名稱 **100% 一致**（2026-12-04 修正最後 1 個匯流排群組成員的名稱，見 D12-12） |
| PCB 連通性與 `kicad-cli pcb drc` 一致 | ✅ 語料中全部 18 塊板的飛線總數與 kicad-cli 相同（2026-12-04 修正 `One-Air-Max`、`CM5_MINIMA_3` 的殘差，見 D12-12）；未佈線的 `multichannel_mixer-unrouted` 148＝148、80 個 net 數量全部一致，以項目 uuid 逐條比對 144/148 條兩端相同（其餘是 MST 在等距候選間的選擇與沒有 uuid 的焊盤） |
| 測試 | ✅ eda-core 157 個測試（135 個預設、22 個需 `kicad-cli`），完整語料模式約 62 秒；前端共 45 個檔案、653 個測試；`tsc`、build 通過 |

### 這次發現並修正的問題
- 孤立與一般網路的自動命名在腳位名稱為 `~` 時，**隨檔案格式版本而不同**（≥ 20250318 保留、更舊的去掉）。該 Phase 的前一位工程師把它當成「孤立腳位」與「一般網路」的差異，造成 5 個 demo 專案的 33 個名稱不一致；以 kicad-cli 二分法找出版本邊界（20250318）後改成依各檔案版本正規化，全部消失（D12-9）。

### 已知缺口
- PCB 連通性效能：銅區很多的板（`RoyalBlue54L-Feather`：267 個銅區、298 塊填充、約 7.6 萬個頂點）計算約 66 秒，瓶頸是大填充多邊形之間的逐邊距離測試（修正前就是如此）。Phase 15 即時飛線前要加上邊的空間索引。
- eda-core 的 Worker 還沒被任何 App 引用，Vite 打包是否正確產生 chunk 尚未驗證（Phase 13 的第一個 App 要確認；`@webos/model3d` 的外掛會設定 `worker.format = 'es'`）。
- 升級舊格式只更新標頭版本，沒有欄位層級的轉換。

## Phase 14（部分）：3D 引擎 `@webos/model3d` — 已完成（封裝編輯器與 3D 模型管理 App 尚未開始）

`web/packages/model3d`：STEP／WRL → GLB 轉換（Worker、可取消、不凍結 UI）、內容雜湊快取（命中 < 1 秒）、three.js 檢視器（旋轉、剖面、量測、疊加、`setTransform`、`dispose` 無洩漏）。STEP 引擎為 `occt-import-js`（LGPL-2.1，使用者已核准）。決策 D14M-1～；授權見 LICENSES.md。

| 項目 | 結果 |
|---|---|
| 6 個真實 STEP 轉 GLB | ✅ 0.3–4 s（BGA-256 的 91.5k 三角形 1.7 s） |
| 真實瀏覽器 + 實際 Gateway CSP | ✅ 0 個 CSP 違規；旋轉、縮放、平移、剖面、量測（已知方塊量得 4.000／2.000 mm）、`dispose` 後 `renderer.info` 回到基準 |
| 100 MB STEP 轉換 UI 不凍結 | ⚠️ **STEP 不達標**：prebuilt OpenCascade WASM 的堆積上限 2 GiB，超過約 10 MB 的 STEP 轉不了（32.7 MB 合成檔失敗，程式碼會偵測並丟出明確錯誤）。WRL 達標（93 MB、5.7 s）。10.7 MB STEP 轉換期間 UI 計時器最大間隔 130–330 ms，取消 100–200 ms 生效 |
| 測試 | ✅ 88 個（另有 10 個需本機語料） |

**已知缺口**：STEP 大檔（見上）；KiCad 模型旋轉／偏移的正負號只依公開行為實作，尚未與真的 KiCad 3D 輸出比對（只需改 `math.ts` 的 `kicadModelMatrix`）；剖面無封蓋、量測只有兩點、點選無 BVH。整合時需在 `web/vite.config.ts` 加入 `model3d()` 外掛。

## Phase 21：圖形化 Git（含指定 repo 自動同步）— 已完成（HTTPS／SSH 私有 repo 與 arm64 未實測）

決策與細節見 DECISIONS.md「Phase 21」，API 合約見 [GIT_API.md](./GIT_API.md)。

### 完成項目
- **安全底層 `internal/git/safe`**：所有 git 呼叫的唯一出口。乾淨環境＋命令列覆寫（hooks、fsmonitor、pager、editor、credential helper、外部 diff／textconv、gpg、gc、非白名單傳輸協定）；repo 設定**白名單**（`filter.*`、`diff.*.command`、`merge.*.driver`、`alias.*`、`include`、`remote.*.uploadpack`、`core.worktree`… 出現即拒絕，可用「隔離」動作移除）；`.git` 符號連結／gitfile／alternates 逃出 volume 的檢查；遠端網址驗證（拒絕 `ext::`／`fd::`／`git://`／內嵌密碼／`-` 開頭／預設拒絕私有網段）；ref、rev、路徑驗證。新增 `vfs.RealDir`。
- **git-service**（Go，gRPC，`always`）＋Gateway REST（`/api/git/*`）＋背景任務 `git.clone|fetch|pull|push`：狀態、圖譜（伺服器端 lane 計算）、diff、blame、檔案歷史、搜尋、**以任意 commit／tag 檢視目錄樹與檔案（不 checkout）**、stage／unstage（含 hunk 與行級）、commit／amend、branch／tag／checkout／merge／rebase（非互動）／cherry-pick／revert／reset／stash、衝突三方內容、remote、submodule（唯讀）、`.gitignore`。
- **憑證**：每位使用者各自的加密儲存（AES-256-GCM，密文綁定資料列），HTTPS token 與 SSH 金鑰（可在系統內產生 ed25519），密鑰不回傳、不進日誌、不放命令列；token 只給同一主機（含重新導向檢查）。
- **自動同步**：登錄 repo（`mirror`／`track`、輪詢間隔 ≥30 秒、可選 `auto_pull`），排程器以 `ls-remote` 偵測新 commit，有變動才 fetch；可 fast-forward 且工作目錄乾淨才更新；永遠不做破壞性操作（分歧只標示 `diverged`）；GitHub／Gitea／GitLab webhook 立即觸發；`git.sync` WebSocket 事件；歷史紀錄；以建立者身分執行並每次重查權限。
- **前端 App `git`**：提交圖譜（canvas、虛擬捲動）、檢視指定 commit／tag 的唯讀模式（檔案樹、檔案、blame、檔案歷史、兩個 commit／tag 比較）、工作目錄（行級暫存）、diff（inline／並排）、分支／標籤／遠端、三方衝突解決器、搜尋、憑證與身分、同步面板（新 commit 提示）；Files 的資料夾選單加「在 Git 開啟」。

### 驗收結果（真實 git 2.43，x86_64）
- **惡意 repo 不執行任何程式碼**（驗收標準）：26 種 hook × 全部操作（含惡意遠端 bare repo）標記檔不存在，且有「不設防時確實會執行」的對照組；38 種危險設定 × 9 種操作＋fetch／push 全部回 `unsafe_repo`；`.git` 符號連結／gitfile／alternates 指向他人 volume 全部拒絕；惡意 clone 來源（惡意設定、hooks、`.gitmodules`、`.gitattributes`、`.git` 目錄項）clone 後沒有執行任何東西、不自動初始化 submodule；數百個參數注入值全部被拒。測試過程找到並修正：`diff.external=` 空值會讓 git 執行空字串（改為對 diff／log／show 一律加 `--no-ext-diff --no-textconv`）；伺服器 302 到別的主機時舊版 askpass 會把 token 交出去（現在 askpass 只回答該憑證的主機）。
- **權限**：唯讀使用者可用全部 13 個 GET、27 個變更端點與 fetch／pull／push／clone 全被拒；無群組使用者完全被拒；他人 repo 不可讀寫。
- **效能（1 萬 commit、859 個 merge，經 gRPC）**：圖譜第一頁（200 筆）62–72 ms、全部載入（5×2000）692 ms；git-service RSS 閒置 15.6 MB、載入後 27.4 MB（尖峰 29.1 MB）。前端：開啟 1 萬 commit 的 repo 到顯示約 360–510 ms（含 mock 計算 lane 約 130 ms），`draw()` 平均 1.5 ms，滾動 p95 17.7 ms（headless 軟體算圖，不代表真實環境）。
- **自動同步（本機 bare repo 當遠端）**：間隔 1 秒時新 commit 約 0.6 秒到達；遠端沒變時 0 次 fetch（只有 `ls-remote`）；最小間隔 30 秒時實測 30.0 秒（track）／30.1 秒（mirror）；webhook 在 1 小時間隔下 177–228 ms 內完成。髒工作目錄只 fetch 並記 `behind`；本機分歧或遠端 force-push 都不覆寫；dest 被刪除或換成別的 repo → error＋暫停；遠端消失 → 退避後恢復；新 tag 到達 mirror。20 個 sync（30 秒間隔）4 分鐘：RSS 25,860 → 26,148 KiB，158 次 `ls-remote`、0 次 fetch。
- **傳輸協定**：SSH（Docker 起 sshd）clone／fetch／push／整個 track 同步成功、未授權金鑰被拒、變更主機金鑰被拒（known_hosts 不被改）；HTTPS token（`git http-backend`＋Basic 驗證）clone／fetch／fast-forward／push 成功，錯誤 token 失敗且不外洩；**真實 GitHub 公開 repo**（`octocat/Hello-World`）在原生與 **Compose 容器內**都 clone 成功（容器內經 `git.clone` 任務，映像為 git 2.47）。
- **整合（真實 gateway＋service-manager＋git-service）**：`scripts/smoke-git.sh` 全部通過（init→commit→tag→以 `rev=v1` 檢視檔案→push／clone 任務→non-ff 被拒→惡意 repo 409＋隔離）；另做了 mock 與真實後端的 GET 回應結構逐端點比對（結構一致，只有因測試 repo 沒有 remote／submodule 而空的陣列不同）；用 Playwright 對真實後端跑前端：檢視標籤（HEAD 不變）、點圖譜 commit 看差異、暫存並提交（作者為登入使用者）、無 console 錯誤；真實後端的自動同步（輪詢 30.3 秒、webhook 0.5 秒、錯誤簽章 401、歷史、在同步的 repo 檢視 tag、憑證 API 不回傳密鑰）與 `git.sync` WebSocket 訊息格式都實測符合。
- **測試**：`go test ./...`、前端 842 個測試通過；Playwright 對 mock 的前端流程 52/52、擴充情境 33/33。
- **記憶體**：git-service 常駐使後端常駐總量（on_demand 全停，RSS 加總）從 122.8 MB 變 **141.2 MB**，仍低於 150 MB 目標但餘裕只剩約 9 MB。

### 未完成與限制（不要當成已通過）
1. **私有 repo 的 GitHub 實測沒做**（沒有憑證）：只用自架的 SSH／HTTPS 伺服器驗證傳輸與驗證流程。Gitea／GitLab 的 webhook 只有簽章向量測試，沒有真實服務。
2. **前端只有以 Playwright 在 headless Chromium 對真實後端跑過幾個主流程**；rebase／cherry-pick／revert／reset 的 UI、三方衝突解決器、同步面板、憑證介面沒有對真實後端點過（只對 mock）；沒有 axe／螢幕閱讀器檢查；headless 環境沒有 CJK 字型，截圖中文字為方塊（環境問題）。canvas 圖譜的無障礙只做了方向鍵與焦點。
3. SSRF 防護是 best-effort（DNS rebinding 與 HTTP 重新導向仍可能繞過）；`vfs.RealDir` 檢查與 git 執行之間有極小的競態；`git.clone` 對不合規的網址是先回 202 再由任務失敗（沒有同步驗證）。
4. 不支援：互動式 rebase、對 merge commit 的 cherry-pick、submodule 寫入、linked worktrees、LFS（`filter.*` 被白名單拒絕，所以含 LFS 設定的 repo 會被標為不安全）、空的遠端 repo、以 tag 當追蹤分支、webhook 密鑰輪替、SHA-1 簽章。
5. 排程中的同步使用擁有者「最後一次呼叫同步 API 時」的群組（群組變更要等下次呼叫才生效）；mirror 在遠端 force-push 後維持 `diverged`，需刪除重建；未驗證的 webhook 垃圾請求可耗盡全域速率限制（沒有每 IP 限制）。
6. git-service 是 `always`（PLAN 原本是 on_demand），原因與記憶體成本見上。arm64／RPi4、bookworm 的 git 2.39 未實測（用到的選項需要 git ≥ 2.29）；大型 repo（GB 級）的記憶體未量測。
7. 前端的 Files 整合（資料夾右鍵「在 Git 開啟」）沒有在瀏覽器點過。

## Phase 9：強化與發布（部署改以 Docker Compose）— 已完成（RPi4 與 24 小時實測未做）

詳見 DECISIONS.md D9-1…9、[DEPLOY.md](./DEPLOY.md)、[SERVICES.md](./SERVICES.md)。

### 完成項目
- Docker Compose 部署：`Dockerfile`（Go、前端、執行階段三階段，`RUNTIME_BASE` 可換）、`compose.yaml`（`gateway`、`manager`、選用 `caddy` profile）、`.env.example`、`scripts/install.sh`（`--kicad --lan --https DOMAIN --admin NAME --host-build-network`）。
- 反向代理與 HTTPS：Caddy（自動憑證，profile `https`）、nginx 與 cloudflared 的設定；Gateway `trust_proxy_cidrs` 與 `X-Forwarded-For`。
- 備份／還原：`gateway backup`／`restore`、`scripts/backup.sh`／`restore.sh`；任務紀錄保留期限；`gateway healthcheck`。
- 外掛服務範本與開發指南。量測腳本 `scripts/measure-memory.sh`（既有）與新的 `scripts/soak.sh`。

### 驗收結果（x86_64 開發機，Docker 29.4.1）
- **測試**：新增 Go 測試——信任代理網段與 `X-Forwarded-For`（含偽造、多層代理、格式錯誤）、備份往返（服務開著時備份、外部 volume、排除項目、`-force`）、惡意封存（`..`、絕對路徑、符號連結、無 manifest、未知 volume、巢狀 db、錯誤版本）、任務清理（只刪舊的已結束任務）、設定解析（含範例設定檔）。
- **Compose 端到端**（臨時資料目錄與埠，不影響正式部署）：映像建置成功；兩容器啟動、gateway 健康、fs／job／sys／term 由 manager 啟動並向 Gateway 註冊；建立帳號、登入、`/api/services` 正常；容器內 `kicad-cli 10.0.8` 可用，實際提交 `eda.export`（pcb `all`）成功並寫回使用者目錄；前端頁面（含 schematic、symbol-editor）200。
- **備份／還原經由容器**：執行中的 gateway 容器內備份成功（3 個資料庫、28 個檔案）；執行中還原被拒絕；停止後以一次性容器還原到全新資料目錄成功，帳號資料庫與使用者檔案俱在。（還原測試時發現備份把 `backups/` 目錄自己的暫存檔也封存了，已改為排除並補測試。）
- **正式切換**：停用 systemd 單元、`docker compose up -d`；既有帳號與資料完整、`/healthz` 200、帶 `CF-Connecting-IP` 的請求在日誌中顯示為該 IP（信任代理網段生效）。
- **範本**：複製範本、`make build`、`make validate-manifests`、以 service-manager 啟動，服務到 `ready`。
- **記憶體**（`scripts/measure-memory.sh`，原生二進位，RSS 加總）：on_demand 服務全部停止時 **122.8 MB**（gateway 58.0、manager 12.1、fs 12.1、job 16.7、sys 12.0、term 11.8；目標 < 150 MB）；開啟 eda-service 後 140.8 MB（eda-service 啟動 204 ms）。容器（`docker stats`，cgroup 工作集）閒置時 gateway 43 MiB、manager 19 MiB。
- **浸泡**（`scripts/soak.sh`，臨時 Compose 堆疊，600 秒、2,663 個請求：列表／服務狀態／256 KB 上傳＋下載＋刪除／每 10 輪一次 `eda.export`）：manager 的匿名記憶體在 eda-service 因任務啟動後約 300 秒進入平台期，之後 32.5–33.6 MiB 不再增長；gateway 呈 GC 鋸齒（9–43 MiB），沒有單調上升。
- **預算保護**：沿用 Phase 3A 的單元測試（`TestMemoryBudgetEvictsLRUIdleService`、`…ExhaustedWhenNothingToEvict`、`TestMemoryLimitKillsService`），這次沒有在容器內另做實測。

### 未完成與限制（不要當成已通過）
1. **RPi4 實測未做**：沒有 RPi4，上面全是 x86_64；arm64 映像（`docker buildx --platform linux/arm64`）沒有建置過；官方 `kicad/kicad` 映像在 arm64 是否存在未確認。
2. **24 小時驗收未做**：只跑了 10 分鐘。`scripts/soak.sh -d 86400` 可在目標機器上重跑；10 分鐘的資料只能說「沒有看到洩漏的跡象」，不能證明沒有。
3. **信任代理的前提未在多機環境驗證**：區網其他機器直連已發布埠時，來源位址保留（Docker 預設的 DNAT 行為）是由原理推得，沒有從另一台機器實測；使用 userland-proxy 或 rootless Docker 時行為可能不同（DEPLOY.md §5.3）。
4. **HTTPS（Caddy profile）沒有實際取得憑證**：這台機器沒有公開網域；只驗證了 compose 設定可解析。nginx 範例未實測。
5. **`runtime: docker` 的服務在 Compose 部署下用不了**（不掛 `docker.sock`），該驅動本身也尚未實作。
6. 容器內的終端機只看得到容器檔案系統；系統監控的 CPU／記憶體多半是整台主機的數值（DEPLOY.md §7）。
7. 備份不加密；符號連結與特殊檔案不備份；還原不刪除備份中沒有的檔案。
8. 腳本驗證程度：`scripts/install.sh` 在既有部署上重複執行驗證過（冪等、不覆寫 `.env` 與資料；執行中發現並修正「`.env` 沒有該鍵時 `grep` 讓 `set -e` 提前結束」的錯誤），**沒有從零（全新機器、沒有 `.env`）完整執行過**，`--https`／`--kicad`／`--admin` 路徑未實際跑過；`scripts/backup.sh`／`restore.sh` 在隔離的臨時堆疊上驗證過（備份、無 `--force` 被拒絕、`--force` 還原、帳號可登入），之後為 `restore.sh` 加上「失敗也會重新啟動服務」的 trap，該修改只做了語法檢查。

## Phase 13：符號編輯器與原理圖補完 — 已完成（有已知缺口；UI 的原理圖部分未經瀏覽器實測）

- **符號編輯器**（`@webos/sym-editor`、`apps/symbol-editor`）：圖形、腳位、多單元／De Morgan、衍生符號、欄位、腳位表與貼上腳位表產生大型符號、庫管理。驗收：144 腳 4 單元 MCU 符號，kicad-cli `sym export svg`／`sym upgrade` 通過，重存結果腳位完全一致；223 個官方符號庫載入存檔位元組相同；已用 Playwright 瀏覽器煙霧測試。
- **原理圖補完**（`@webos/sch-tools`、`apps/schematic`）：自動 junction、annotation、ERC、BOM、SVG／PDF、搜尋取代、cross-probing 訊息格式。驗收：12 個專案 × 2 種設定，ERC 各類型違規**數量與 kicad-cli 相同**；BOM 在 8 專案 × 4 選項與 kicad-cli 位元組相同；編輯往返（階層、符號、導線、標籤、電源、NC）kicad-cli 接受且網表正確；既有 4293 個 junction 全部找回。
- **已知缺口**：原理圖 UI **沒有任何瀏覽器實測**（只有 13 個無瀏覽器模型測試）；`pin_to_pin` 對象腳位型別一致率約 85%；部分規則點名的項目與 KiCad 不同；bus 類規則、`lib_symbol_mismatch` 未實作；SVG／PDF 文字與 kicad-cli 不完全相同；符號編輯器畫布無法拖曳線／弧／Bezier 頂點；嵌入模式的開啟／存檔與庫表路徑未對真 Gateway 跑過；eda-core 的 `transformAngle` 對符號庫 y 軸方向有誤（以 `sym-editor/xform.ts` 繞過）、未連接 bus 中段的 bus entry。細節見 DECISIONS.md Phase 13。

## Phase 11A：PDF 檢視器 — 已完成

插入在 Phase 11 與 12 之間的小 Phase（PLAN 已新增並說明；Phase 19 的 PDF 預覽改為已完成）。純前端，沒有後端服務。

### 完成項目
- 新 App「PDF 檢視器」（`web/apps/pdf`，pdf.js 6.4.299，Apache-2.0）：連續捲動、只繪製可見頁面、HiDPI、縮放（符合寬度／符合頁面／百分比／Ctrl＋滾輪）、旋轉、頁碼跳轉、文字層（選取複製）、全文搜尋（標示與上一個／下一個）、大綱與縮圖側欄、內部連結跳頁、外部連結確認、密碼保護 PDF、壞檔與非 PDF 的錯誤訊息、下載。
- `.pdf` 的 `fileHandlers`（preview）；檔案管理員雙擊開啟；KiCad 檢視器的匯出結果中的 PDF 有「預覽」按鈕，直接用 PDF 檢視器開啟。
- `web/scripts/copy-pdfjs.mjs`（`predev`／`prebuild`）把 pdf.js 的字型、CMap、ICC、WASM 複製到 `public/vendor/pdfjs/`（不進版本控制）。
- 設計決策 D11A-1～10，授權記錄於 `docs/LICENSES.md`。

### 驗收結果（在瀏覽器實測，經 Gateway 的真實 CSP）
| 項目 | 結果 |
|---|---|
| 多頁 PDF 可捲動、縮放、搜尋、選取文字 | ✅ 120 頁測試檔（含橫向頁、大綱、連結）；搜尋 `needle 77` → 1 筆，跳到第 77 頁並標示；頁碼跳轉、大綱、縮圖、放大、旋轉皆正確 |
| KiCad 匯出的 PDF | ✅ 由匯出結果的「預覽」開啟，文字層正確擷取（`KiCad E.D.A. 10.0.8`、`R1 10k`…） |
| 記憶體不隨頁數線性成長 | ✅ 從第 1 頁捲到第 120 頁，同時存在的畫布最多 4 個；縮圖同樣延遲載入與釋放 |
| 密碼 PDF | ✅ 提示輸入；錯誤密碼顯示「密碼不正確」；正確密碼後可檢視 |
| 壞檔與非 PDF | ✅ 顯示「這不是有效的 PDF 檔案，或檔案已損毀」與重試按鈕 |
| 連結 | ✅ 內部連結跳頁；`javascript:` 連結被阻擋並提示；外部連結先要求確認 |
| 無 CSP 違規 | ✅ 此頁面維持嚴格的 `style-src 'self'` |
| 測試 | ✅ `apps/pdf/model.test.ts` 22 個（縮放、版面與可見範圍〔含與暴力解比對〕、輸出解析度上限、搜尋對應、連結安全、PDF 檔頭）；前端共 27 個檔案、420 個測試通過；`tsc`、`npm run build` 通過 |

### 已知問題
- 只顯示頁面內容與連結；表單欄位、註解、附件、數位簽章不顯示（也不執行 PDF 內的 JavaScript）。
- 搜尋標示需要瀏覽器支援 CSS Custom Highlight API（沒有時仍能搜尋與跳頁）。
- 沒有列印功能（見 D11A-10）。
- 含橫向頁的文件在「符合寬度」時有水平捲軸。

## Phase 11：共用基礎設施 — 已完成（FPS 目標待真實 GPU 驗證）

### 完成項目
- **App manifest v2**：`fileHandlers[{ext, mime, role: open|edit|preview, priority}]`；檔案管理員「開啟方式」與「設為預設應用程式」（依副檔名保存於設定）；雙擊以使用者預設、否則最高優先序開啟。新增 SDK 方法 `app.handlers`／`app.openWith`／`app.setDefault`、`jobs.submit`／`jobs.cancel`。
- **`web/packages/`**（別名 `@webos/*`，與 PLAN 的頂層 `packages/` 不同，見 DECISIONS D11F）：`worker`（Worker 池：取消、進度、Transferable、錯誤隔離、無洩漏）、`gl2d`（WebGL2 實例化繪圖：線／弧／多邊形／圓／SDF 文字、視圖矩陣、R-tree）、`cmd`（command／transaction／undo-redo、選取模型）、`geom`（Clipper2 WASM 封裝，建置時改寫 `new Function` 以符合 CSP）、`settings`（設定、快捷鍵、主題）。
- **示範 App**「繪圖示範」`apps/gl-demo`：10 萬線段、平移縮放、框選、undo/redo（含 1000 步壓力測試）、可取消的 Worker 任務、geom 疊圖；`?bench=1` 會自動量測並設定 `window.__bench`。
- **eda-service 骨架**（附 `service.yaml`，`on_demand`）：gRPC `EdaService`，`internal/eda` 的函式庫索引為 SQLite FTS5（`parts` 表與觸發器、bm25 排序、查詢字串以引號包裝防 FTS 語法注入、批次交易、上限檢查），測試涵蓋更新後 FTS 一致、刪除、持久化、注入嘗試。
- 授權記錄：`docs/LICENSES.md`。

### 驗收結果
| 項目 | 結果 |
|---|---|
| undo/redo 1000 步 | ✅ 每一步都檢查狀態（`packages/cmd` 測試） |
| Worker 任務可取消不洩漏 | ✅ 測試檢查存活 worker／listener／計時器 |
| R-tree 與暴力搜尋比對 | ✅ 隨機資料 |
| 10 萬線段一次 draw call、只上傳一次 | ✅ fake GL 測試；CPU 提交約 0.1 ms／幀 |
| ≥ 60 fps（開發機）、≥ 30 fps（一般筆電） | ⚠️ **未驗證**：本機沒有 GPU，只有軟體光柵（SwiftShader）：10 萬線段約 0.7 fps、1 萬約 7 fps，不能代表實機。請在有 GPU 的機器開 `/apps/gl-demo/?bench=1` 量測 |
| 前端測試／型別檢查／建置 | ✅ 26 個檔案、398 個測試；`tsc` 通過；`npm run build` 產生 `clipper2z-*.wasm` |

### 已知問題
- 淺深色主題只有 gl-demo 與 `@webos/settings` 的 Theme；殼層與其他 App 尚未支援深色。
- clipper2-wasm 的 `*D`（小數）API 縮放不精確，封裝改用 64 位元整數 API 自行縮放（D11F-10）。
- 建置會印出 clipper 膠水碼 `module` 外部化的無害警告。

## Phase 10：KiCad 初步整合 — 已完成

### 完成項目
- **檢視**：KiCanvas（MIT，預建 bundle 放在 `web/public/vendor/kicanvas/`）。雙擊 `.kicad_sch`／`.kicad_pcb`／`.kicad_pro` 開啟「KiCad 檢視器」（`.kicad_pro` 載入整個專案）。檔案經新的 `GET /api/fs/files/<volume>/<path...>` 提供（同 download 的權限、Range 與安全標頭）。
- **匯出與檢查**：`eda.export` 任務（job-service）→ eda-service 呼叫 `kicad-cli`：Gerber＋鑽孔（另打包 zip）、PDF、SVG、BOM、網表、DRC、ERC；結果寫回 `<輸入目錄>/<檔名>-export/`，回報違規數；進度走 job-service，可取消（終止 kicad-cli）。
- **App 啟動流程（R6）**：開啟 KiCad 檢視器 → 取得 eda-service 租約 → 顯示「啟動中」（依 `service.state` 事件更新）→ 就緒後載入；失敗（逾時、記憶體不足、服務失敗）顯示訊息與「重試」；關閉視窗釋放租約；每 10 秒心跳、遺失租約自動重取；頁面關閉以 keepalive 釋放。
- 後端細節見下方 Phase 3A 與 DECISIONS（D3A-*、D10-*、DR-*）。

### 驗收結果
| 項目 | 結果 |
|---|---|
| 對範例專案完成檢視 | ✅ 在瀏覽器中實測：雙擊 `.kicad_sch` → 啟動中畫面 → KiCanvas 顯示原理圖 |
| 全部匯出 | ✅ 真 `kicad-cli` 10.0.8：原理圖 5 個檔案（ERC 4 項違規）；電路板 24 個檔案（含 Gerber zip、DRC 2 項違規）；PDF 檔頭為 `%PDF`。瀏覽器 UI 與 `scripts/smoke-eda.sh` 都驗證過 |
| 服務在閒置後自動停止 | ✅ 瀏覽器中關閉視窗後約 20 秒（測試用 idle_timeout）eda-service 行程消失；`smoke-eda.sh` 以 4 秒驗證且無殘留行程 |
| 權限／路徑 | ✅ 其他使用者的檔案不可達；唯讀使用者不能寫結果；`user:/../..` 被拒；結果寫入前經 VFS 權限檢查；錯誤訊息不含實體路徑；暫存目錄在成功、失敗、取消後都清除 |
| Go 測試 | ✅ `make test` 全部通過；svcmgr／eda／jobs 以 `-race` 通過；`make build-arm64` 成功 |

### 安全檢查
- kicad-cli 只在暫存目錄執行、環境變數白名單、行程群組、逾時；專案暫存不跟隨符號連結、不複製隱藏目錄、有檔案數與大小上限。
- Gateway 提交 `eda.*` 任務時覆寫 `groups`（防止偽造身分提權）；測試涵蓋。
- KiCanvas 的 resolver 拒絕 `..`、反斜線與空名稱；CSP 只對 `apps/kicad/` 放寬 `style-src`，`script-src` 只加 `'wasm-unsafe-eval'`（D10-6）。
- 圖示字型改用本機子集，前端不連第三方。

### 已知問題
- `kicad-cli` 在本機以 Docker 執行（`scripts/kicad-cli-docker.sh`），每次呼叫有容器啟動負擔（匯出全部約 14 秒）；有系統套件的 `kicad-cli` 會快很多。
- 檢視器目前只讀；原理圖／PCB 原生編輯在 Phase 13–16。
- KiCanvas bundle 固定版本（sha256 記錄於 LICENSES.md）；升級時需重新驗證 CSP 與 resolver 行為。

## Phase 3A：服務管理器（最小可用版）— 已完成

### 完成項目
- `proto/webos/servicemanager/v1`：`Ensure`、`Acquire`、`Heartbeat`、`Release`、`Start`、`Stop`、`Restart`、`List`、`Get`、`Watch`、`SetPolicy`、`Logs`。
- `internal/svcmgr`：manifest（解析、驗證、載入、依賴循環偵測、受信目錄檢查）、`Driver` 介面與 `process` 驅動、狀態機（stopped → starting → ready ⇄ idle → stopping → stopped；failed）、lease＋心跳逾時、閒置倒數、依賴自動拉起與反向停止、重啟退避、記憶體預算＋LRU 淘汰、`memory_limit_mb` 以 RSS 取樣強制、`/proc` 記憶體與 CPU 統計、日誌環狀緩衝、SO_PEERCRED、Gateway 端 `ServiceClient` 與友善錯誤。
- `cmd/service-manager`（含 `validate` 子命令）；Gateway 新增 `/api/services*`、`/api/eda/info`、WebSocket `service.state`。

### 驗收結果
| 項目 | 結果 |
|---|---|
| 單元測試（狀態機、lease、idle、預算、依賴循環） | ✅ 假驅動；`-race` 通過 |
| 整合測試：啟動／閒置停止／`kill -9` 後偵測並重啟／依賴連動 | ✅ 以測試執行檔兼任假 gRPC 服務，走真正的 `process` 驅動；另有 `scripts/smoke-eda.sh` 以實際二進位驗證 |
| 惡意 manifest（privileged、越界掛載、路徑逃逸、符號連結、未釘 digest、host network…）被拒 | ✅ 30+ 案例 |
| 在 RPi4 上實測無殘留行程並記錄啟動時間 | ⏳ 未做（沒有 RPi4）；在開發機（x86_64）：eda-service 啟動 105 ms（manager 回報）；`scripts/measure-memory.sh` 可在 RPi4 重跑 |

### 量測（開發機，x86_64；RSS）
| 狀態 | 常駐總量 |
|---|---|
| on_demand 全部停止（gateway 57 ＋ manager 12 ＋ fs 12 ＋ job 16 ＋ sys 12 ＋ term 12 MB） | **約 121 MB（目標 < 150 MB ✅）** |
| 開啟 eda-service 後（eda 約 16 MB） | 約 139 MB |

### 已知問題
見上方「v2 遷移」表：docker／remote／systemd 驅動、RPi4 實測（R8）。

## Phase 8：內建 App（檔案管理員、編輯器、媒體檢視器、系統監控、終端機） — 已完成

### 完成項目

| 位置 | 內容 |
|---|---|
| `internal/vfs`、`cmd/gateway/fs.go` | `VolumeInfo.Trash`、`GET /api/fs/volumes`、`download?inline=1`（媒體白名單 + `nosniff` + CSP sandbox，支援 HTTP Range） |
| `web/src/sdk`、`web/src/api.ts` | `fs.upload`（進度、取消）、`fs.volumes`、`cancel`、`downloadUrl(path, inline)` |
| `web/src/lib/` | `paths`、`format`、`filetypes`、`errors`（英文錯誤轉中文） |
| `web/apps/shared/` | `base.css`（主題、按鈕、工具列、選單）、`dialog.ts`（確認／輸入／多選對話框） |
| `web/apps/files/` | 檔案管理員：列表／排序、點選／Ctrl／Shift／方向鍵、麽包屑、搜尋、新增資料夾／文字檔、上傳（按鈕與拖放，含資料夾遞迴，進度與取消，衆名詢問）、重新命名、剪下／複製／貼上、拖放移動（Ctrl = 複製）、刪除／回收桶還原／永久刪除、右鍵選單、下載、即時刷新 |
| `web/apps/editor/` | 文字／程式碼編輯器：textarea + 上色的 `pre`、行號、語法上色（約 15 種）、Tab 縮排／自動縮排、尋找／取代、保留換行／BOM、儲存時檢查外部修改、另存新檔、二進位／唯讀 volume 為唯讀 |
| `web/apps/viewer/` | 圖片（縮放／適合視窗）、影片與音樂（原生 controls，經 Range 串流，音樂可連續播放）、同資料夾上／下一個 |
| `web/apps/monitor/` | CPU（每核心）、記憶體、負載、磁碟、網路、溫度，走勢圖 |
| `web/apps/terminal/` | 自行實作的 VT 模擬器（`vt.ts`）、按鍵轉換（`keys.ts`）、繪製（`render.ts`）、捲動緩衝、輸入法、複製／貼上、大小調整、連線中斷後按 Enter 重連；僅管理員 |

### 驗收結果

- `make test`、`make test-race`、`make build-all`、`GOARCH=arm64 go vet ./...` 全部通過；`make web-test`：型別檢查通過、**136** 個 vitest 測試通過（Phase 7 為 41）。
- 以 `scripts/dev-run.sh` 啟動真實系統（獨立資料目錄），用瀏覽器完成，**全程沒有使用 curl**：
  - 登入 → 開檔案管理員 → 新增資料夾「照片」。
  - 拖放上傳 3 個檔案（`a.png`、`notes.md`、300 KB 的 `big.bin`），列表立即出現。
  - F2 重新命名 `big.bin` → `large.bin`；Ctrl+X、進入「照片」、Ctrl+V 移動 `a.png`；Alt+← 回上一頁；Delete 永久刪除 `large.bin`（user 沒有回收桶，對話框明確寫「永久刪除」）。
  - 雙擊 `notes.md` 開啟編輯器（Markdown 上色），輸入文字、Ctrl+S 儲存，伺服器端內容已更新。
  - 雙擊 `a.png` 開啟媒體檢視器，圖片正確載入；`inline=1` 的 Range 請求回應 `206`、`Content-Range: bytes 0-9/70`、`image/png`、`nosniff`。
  - 系統監控即時更新（CPU、記憶體、磁碟、網路）；終端機執行 `echo hello-$((6*7)); ls --color=always /`，輸出正確，標題跟著 shell 改變。
  - 主控台沒有任何錯誤或 CSP 違規。
- 建置輸出：最大的 App 為終端機 JS 23.5 kB（gzip 9.3 kB），檔案管理員 21 kB。
- 瀏覽器驗收時發現並修正：(1) 共用 CSS 排在 App 自己的 CSS 之後而覆寫樣式（D8-10）；(2) 編輯器縮排實作對 Tab 單位的「取消縮排」只移除了一半空白；(3) 貼上序列只移除一次結束標記，可被 `ESC[20ESC[201~1~` 拼回（改為迴圈移除）。

攻擊／邊界測試：
- 下載：`inline` 白名單、SVG／HTML 不會以 inline 類型回應（前端與後端皆有測試）。
- 名稱：空白、`.`、`..`、`/`、`\`、控制字元、超過 255 位元組的名稱都被前端拒絕（伺服器仍會再次驗證）。
- 剪貼簿資料視為不可信（型別、數量、長度）；貼上計畫不會覆寫、不會把資料夾移到自己裡面。
- SDK：`fs.upload` 只接受 Blob、`cancel` 驗證 id、`inline` 只接受布林值 `true`。
- 尋找／取代一律當作純文字（不會解釋正則或 `$&`）。
- 終端機 VT：巨大／畸形參數、超長 OSC 標題（長度限制、去除控制字元、不會回送到 shell）、DCS／APC 內容、C1 控制字元、`REP` 重複次數上限，皆無影響；只回應 DSR／CPR／DA。
- 貼上注入：內容中的 `ESC[201~` 無法提前結束 bracketed paste。

### 已知問題

- 關閉編輯器視窗時不會提示未儲存的變更（標題列有 ● 標記）。
- 終端機調整大小時不重新排版、不支援滑鼠回報（vim 的滑鼠、tmux 滑鼠無效）。
- 資料夾無法打包下載；一次下載多個檔案可能觸發瀏覽器的「允許多重下載」提示。
- 回收桶還原一律放到磁磟區根目錄（D8-6）。
- 搜尋結果上限 100 筆，且不會自動刷新。
- 編輯器大於 64 KiB 不上色、大於 8 MiB 拒絕開啟（可下載）。
- 未在真實瀏覽器中播放影片、音樂（沒有測試素材），僅驗證 Range 回應與圖片。

## Phase 7：前端桌面殼層 — 已完成

### 完成項目

| 檔案 | 內容 |
|---|---|
| `web/package.json`、`tsconfig.json`、`vite.config.ts` | TypeScript 7 + Vite 8 + Vitest 5（只有這三個開發依賴，版本固定；無執行期依賴、無 UI 框架）；多頁建置（殼層 + 各 App）；開發伺服器代理 `/api`、`/ws` |
| `web/src/wm/model.ts` | 視窗管理純模型：開啟（階梯排列）、關閉、焦點、Z-order、移動／縮放（大小上下限、標題列永遠可抓回）、最大化／還原、最小化、工作列切換、瀏覽器縮放時重新限制、排列視窗、版面序列化與**不可信資料驗證** |
| `web/src/wm/view.ts` | 視窗 DOM：pointer capture 拖曳、三邊縮放、雙擊標題列最大化、標題列右鍵選單；拖曳時停用 iframe 指標事件 |
| `web/src/desktop.ts` | 桌面圖示、工作列（開始選單、視窗按鈕、CPU／RAM、使用者、時鐘）、右鍵選單、通知（任務完成／失敗）、`/ws` 事件轉發、檔案關聯、版面保存（localStorage，依使用者分開） |
| `web/src/login.ts`、`main.ts` | 登入畫面（401／429 訊息）、Session 失效回到登入畫面 |
| `web/src/sdk/protocol.ts`、`host.ts`、`client.ts` | App SDK（postMessage）：`session.me`、`app.args/open/launch`、`window.setTitle/close/focus`、`notify`、`events.subscribe`（fs/job/sys）、`fs.list/stat/search/mkdir/move/copy/delete/read/write/downloadUrl` |
| `web/src/apps.ts` | 內建 App 清單、依 `/api/registry` 動態建立檔案關聯 |
| `web/src/events.ts` | `/ws` 客戶端：指數退避重連（1→30 s），4001 回登入畫面，1013 立即重連 |
| `web/src/api.ts` | REST 包裝（CSRF 標頭、錯誤／Retry-After、401 處理）、檔案 API |
| `web/apps/about/` | 內建 App「關於 WebOS」：示範 SDK（身分、檔案、即時事件、開新視窗、通知、改標題） |
| `cmd/gateway/static.go` | 提供 `gateway.web_dir`：`os.Root`（符號連結無法逃出）、不列目錄、不提供隱藏檔、CSP、`/assets/` 長期快取、只允許 GET／HEAD |
| `Makefile` | `make web`（建置到 `web/dist`）、`make web-test`（型別檢查 + vitest） |
| `scripts/dev-run.sh` | 一鍵建置並啟動 Gateway 與 4 個服務；`--vite` 啟動前端開發伺服器 |

### 驗收結果

- `make test`、`make test-race`、`make build-all`、`GOARCH=arm64 go vet ./...` 全部通過；`make web-test`：型別檢查通過、41 個 vitest 測試通過（視窗模型 14、版面驗證、檔案關聯、SDK 協定與分派、API、事件串流）。
- 以 `scripts/dev-run.sh` 啟動真實系統，用瀏覽器（Playwright）驗收：
  - **登入後看到桌面**：圖示、工作列、即時 CPU／RAM（`CPU 3% · RAM 59%`）。
  - **同時開多個視窗**：雙擊圖示開一個，再從 App 內以 SDK `app.launch` 開第二個；兩個 App 都即時收到 sys 事件。
  - 拖曳（112,24 → 312,144）、右下角縮放（800×428 → 643×321）、最大化（填滿 1246×611）、雙擊標題列還原、工作列點選已聚焦的視窗會最小化，再點一次還原、App 發出的通知顯示為 toast。
  - **重新整理後還原視窗配置**：位置、大小、最小化狀態與焦點完全一致（`localStorage` 鍵 `webos.layout.v1:admin`）。
  - 上傳檔案後，App 的「即時檔案事件」顯示 `create user:/hello.txt (admin)`；提交 `demo.sleep` 任務後出現「任務完成」通知。
  - 右鍵選單（排列視窗／全部最小化／重新整理／關於）、開始選單、登出、錯誤密碼訊息；換成 alice 登入看不到 admin 的版面。
  - 主控台沒有任何錯誤或 CSP 違規。
- 建置輸出：殼層 JS 22.7 kB（gzip 8.4 kB）、CSS 5.8 kB。

攻擊／邊界測試：
- 版面資料來自 localStorage，視為不可信：非法 appId（`../../evil`、`javascript:`）、非數字或極大的座標、非字串標題、過長或非字串參數、`__proto__` 鍵（原型污染）、超過 50 個視窗，全部被略過或截斷（`parseLayout` 測試）。
- SDK：只接受同源，且來自已開啟視窗的 iframe 的訊息；方法白名單（`eval`、`constructor` 等被拒）；所有參數重新驗證型別與長度；`fs.read` 拒絕目錄與超過 64 MiB 的檔案；`session.me` 只回傳身分欄位；視窗操作只作用在呼叫者自己的視窗。
- 靜態檔案：`/.env`、`/assets/../.env`、逃出的符號連結、`%2e%2e` 穿越、目錄列表全部是 404；POST 回 405。
- 所有文字以 `textContent` 插入（不使用 `innerHTML`）；CSP 禁止 inline script／style，建置輸出已確認沒有 inline script。

### 安全檢查

- [x] 前端不直接處理路徑，所有檔案操作經 Gateway → VFS
- [x] CSP：`script-src 'self'`、`style-src 'self'`、`frame-src 'self'`、`frame-ancestors 'self'`、`object-src 'none'`、`base-uri 'none'`
- [x] 不可信輸入（localStorage、postMessage、registry 資料）都經過驗證
- [x] 會改變狀態的請求都帶 CSRF 標頭；Cookie 仍為 HttpOnly + SameSite=Strict
- [x] 版面依使用者分開保存
- [ ] 上傳限制、終端機：沒有變更

### 已知問題

1. 內建 App 以**同源、未沙箱化**的 iframe 載入（受信任的第一方程式碼）。第三方 App 若要嵌入，需要沙箱化與獨立來源（Phase 9 的外掛範本處理，見 D7-3）。
2. Phase 7 只有「關於」一個內建 App；檔案管理員、編輯器、檢視器、系統監控與終端機 App 在 Phase 8 加入。目前沒有服務宣告副檔名，所以檔案關聯表是空的（邏輯已有測試）。
3. 透過連接埠轉發或反向代理時，所有使用者的來源 IP 都相同，登入失敗的 IP 節流會互相影響（驗收時觀察到）；部署到反向代理後需要信任 `X-Forwarded-For`（Phase 9 加入可設定的信任代理清單）。
4. 視窗 DOM（`view.ts`、`desktop.ts`）沒有單元測試（不引入 jsdom），以瀏覽器驗收涵蓋；可測的邏輯都放在純模組。
5. 版面只存在瀏覽器；換一台電腦不會同步。

---

## Phase 6：sys-service 與 term-service — 已完成

### 完成項目

| 檔案 | 內容 |
|---|---|
| `proto/webos/sys/v1/sys.proto` | `SysService`：Get、Watch（server-streaming） |
| `proto/webos/term/v1/term.proto` | `TermService`：Session（雙向串流：open／input／resize ↔ output／exit） |
| `internal/sysinfo` | 解析 `/proc/stat`（整體與各核心 CPU%）、`/proc/meminfo`、`/proc/loadavg`、`/proc/uptime`、`/proc/net/dev`（速率）、`/sys/class/thermal`、`statfs`；週期取樣並發布；gRPC 服務 |
| `internal/term` | pty 終端機：只限 admin、同時最多 8 個、閒置逾時、resize、最小化環境變數、結束時對整個工作階段送 SIGHUP（寬限後 SIGKILL）、開啟／關閉稽核日誌 |
| `cmd/sys-service`、`cmd/term-service` | 服務主程式（註冊為 `sys`、`term`） |
| `cmd/gateway/ws.go` | `/ws` 新增 `{"type":"sys","sys":{...}}` 訊息；Session 守護抽成 `guardSession`／`wsCloser`，`/ws` 與 `/ws/term` 共用 |
| `cmd/gateway/term.go` | `GET /ws/term?cols=&rows=`（admin）：二進位幀是終端機資料，文字幀是 JSON 控制訊息 |
| `scripts/smoke-sys-term.sh` | 以實際二進位檔執行的驗收腳本 |

`/ws/term` 協定：

- 客戶端 → 伺服器：二進位幀是鍵盤輸入；文字幀 `{"type":"resize","cols":N,"rows":N}`（範圍 1..1000）。
- 伺服器 → 客戶端：二進位幀是終端機輸出；shell 結束時送文字幀 `{"type":"exit","code":N,"reason":"exited|idle_timeout"}`，再以 1000 關閉。
- 其他關閉碼：4001 Session 失效、1008 權限不足、1013 工作階段數已滿、1011 term-service 無法使用、1001 伺服器關閉。

### 驗收結果

`make test`、`make test-race`、`make build-all`、`GOARCH=arm64 go vet ./...` 全部通過。覆蓋率：sysinfo 93.1%、term 91.8%、gateway 86.5%、sys-service 83.3%、term-service 82.1%。

`scripts/smoke-sys-term.sh`（實際的 6 個行程，sys 取樣週期 1 s）：

```
== /ws sys snapshots (interval 1s)
sys #1 +0ms cpu=0.0% cores=2 mem=1784/3915MiB load=0.49,0.34,0.24 disks=data,user,shared temps=[] net=docker0:0B/s,eth0:0B/s,eth1:0B/s,eth2:0B/s
sys #2 +672ms cpu=23.2% cores=2 mem=1802/3915MiB ... net=...,eth1:651B/s,eth2:329B/s
sys #3 +1673ms cpu=3.0% cores=2 mem=1802/3915MiB ... net=...,eth1:732B/s,eth2:528B/s
== /ws/term as admin
control: {"code":5,"reason":"exited","type":"exit"}
stty sizes: 30 100 -> 43 132
user=triangle term=xterm-256color
close code: 1000
== /ws/term as non-admin
HTTP status                             403
non-admin /ws/term closed, code 1006
== registry
"name":"fs" "name":"job" "name":"sys" "name":"term"
== audit log (term-service)
"msg":"terminal opened","user":"root","pid":58388
"msg":"terminal closed","user":"root","pid":58388,"reason":"exited","code":5,"duration":"1s"
```

（開發機是虛擬機，沒有 thermal zone，所以 `temps=[]`；RPi4 會有 `cpu-thermal`。測試以假的 sysfs 驗證了溫度解析。）

攻擊／邊界測試：
- 非 admin：Gateway 在升級前回 403，term-service 也獨立回 PermissionDenied（縱深防禦）；未登入回 401；跨站 Origin 回 403。
- 登出後已開啟的終端機以 4001 關閉，shell 被結束。
- 客戶端斷線時，整個工作階段（包括被 job control 放到其他行程群組的背景工作）都被結束（`TestDisconnectKillsProcessGroup`）。
- shell 不繼承服務的環境變數（`TestMinimalEnvironment`：`WEBOS_*` 不可見）。
- 無效的大小（0、>1000）、第一則訊息不是 open 時回 InvalidArgument；超過工作階段上限回 ResourceExhausted。
- sys 快照的磁碟只有 volume 名稱，不含實體路徑；計數器倒退（介面重啟）不會產生異常速率；`/proc` 讀取失敗時欄位留空。

### 安全檢查

- [x] 終端機需要 admin，Gateway 與 term-service 都檢查；連線期間持續重新驗證 Session
- [x] 終端機開啟與關閉都寫入稽核日誌（使用者、pid、原因、時間長度），不記錄輸入內容
- [x] 閒置逾時（預設 15 分鐘，雙向都沒有資料才算閒置）
- [x] gRPC socket 0600；`/ws/term` 檢查 Origin
- [x] sys 資訊不含實體路徑
- [x] 所有檔案存取經過 VFS（本 Phase 未新增；終端機本身是 admin 的完整 shell，見已知問題 1）

### 已知問題

1. 終端機以服務帳號身分執行完整 shell，可以繞過 VFS 存取任何服務帳號能存取的檔案；這是功能本身的性質，因此只開放給 admin。建議以權限最小的專用帳號執行 term-service（Phase 9 的 systemd unit 會設定）。
2. 用 `nohup`／忽略 SIGHUP 的背景行程在終端機關閉後會繼續執行（與一般終端機行為相同）。
3. sys-service 不論有沒有訂閱者都會週期取樣（每 2 s 讀幾個 /proc 檔案，負載可忽略）。
4. 每個 `/ws` 連線各自開一條 sys 串流；連線很多時可改為 Gateway 共用一條（目前規模不需要）。

---

## Phase 5：WebSocket 事件通道與 job-service — 已完成

### 完成項目

| 檔案 | 內容 |
|---|---|
| `proto/webos/job/v1/job.proto` | `JobService`：Submit/Get/List/Cancel + server-streaming `Watch` |
| `internal/jobs/manager.go` | SQLite 持久化任務佇列：提交、進度（記憶體即時、資料庫每秒最多寫一次）、取消（排隊中立即取消，執行中通知處理器）、結果（≤64 KiB）、併發上限、panic 隔離、重啟恢復（running → queued） |
| `internal/jobs/demo.go` | 示範任務 `demo.sleep`（`{"seconds":1..3600}`），每 100 ms 回報進度 |
| `internal/jobs/grpc.go` | gRPC 介面：一般使用者只能看到／取消自己的任務（他人任務回 NotFound），admin 可存取全部；Watch 以擁有者過濾 |
| `cmd/job-service` | 服務主程式（`<data_dir>/jobs.db`、`jobs.concurrency`、註冊為 `job`） |
| `cmd/gateway/jobs.go` | `POST /api/jobs`、`GET /api/jobs`、`GET /api/jobs/{id}`、`POST /api/jobs/{id}/cancel` |
| `cmd/gateway/ws.go` | `GET /ws`：同源檢查；合併三個來源：Gateway 本身 VFS（上傳）事件、fs-service `Watch`、job-service `Watch`；上游中斷以指數退避重連；輸出佇列滿時丟棄；寫入逾時；每分鐘重新驗證 Session；伺服器關閉時送出 1001 |
| `scripts/smoke-jobs.sh` | 以實際二進位檔執行的驗收腳本（WebSocket 客戶端用 Node 內建 `WebSocket`） |

WebSocket 訊息格式（伺服器 → 瀏覽器，JSON 文字幀）：

```json
{"type":"fs","event":{"type":"create|modify|delete|move","path":"shared:/a","old_path":"...","user_id":"alice"}}
{"type":"job","job":{"id":"…","owner":"alice","type":"demo.sleep","state":"running","progress":0.42,"message":"…",...}}
```

關閉碼：`4001` Session 過期／登出／撤銷（前端應導向登入頁）、`1013` 群組變更（重新連線即可）、`1001` 伺服器關閉、`1008` 客戶端送出資料訊息。

### 驗收結果

`make test`、`make test-race`、`make build-all`、`GOARCH=arm64 go vet ./...` 全部通過。覆蓋率：jobs 92.9%、gateway 86.5%、job-service 78.6%。

`scripts/smoke-jobs.sh`（實際的 gateway + fs-service + job-service 行程）：

```
login                                       200
mkdir shared:/hello (another connection)    201
upload user:/a.txt                          201
ws got fs events                            {"type":"fs","event":{"type":"create","path":"shared:/hello","user_id":"root"}} {"type":"fs","event":{"type":"create","path":"user:/a.txt","user_id":"root"}}
submit demo.sleep 30s                       60797515bb3b3dcf0a757257dd6f8c30
ws progress updates                         22
latest progress                             "progress":0.0666813228
cancel                                      200
ws final state                              "state":"canceled"
queue 2 x 3s jobs, kill -TERM job-service   …
job c1140aa5… after restart                 "state":"succeeded"
registry has job                            "name":"job"
ws still connected (no close)               0
```

job-service 重啟期間 WebSocket 不中斷；Gateway 會自動重連上游串流。

主要測試：
- `TestConcurrencyLimit`：上限 2 時，同時執行的任務數最多 2。
- `TestCancelQueuedAndRunning`、`TestCancelRace`（40 個任務邊執行邊取消，全部到達最終狀態）、`TestSlowHandlerIgnoringCancelStillCanceled`。
- `TestRestartRecovery`：正常關閉與模擬當機兩種情況，任務都會重新執行。
- `TestProgressPublishedAndThrottled`：每次回報都會發布，資料庫寫入受節流；進度夾在 0..1；訊息截斷時保持 UTF-8 合法。
- `TestWSFileEventsAcrossConnections`：alice 的第二個連線收到變動（經 fs-service 與經 Gateway 上傳兩種來源都有）；bob 收得到 shared 事件、收不到 alice 私人目錄的事件。
- `TestWSJobProgressAndCancel`：收到進度、取消後收到 canceled；bob 收不到 alice 的任務。

攻擊測試：
- 未登入連 `/ws` 回 401；跨站 Origin（CSWSH）回 403。
- 登出或管理員撤銷 Session 後，已開啟的 WebSocket 在重新驗證時以 4001 關閉。
- 客戶端送出資料訊息即以 1008 關閉；讀取上限 4 KiB。
- 他人任務的 Get／Cancel 回 404（不洩漏是否存在），List 只列出自己的任務；未知任務類型回 400；缺 CSRF 標頭回 403。
- 處理器 panic 時，任務以 `internal error` 失敗，panic 內容只記入伺服器日誌。
- job-service 停止時 API 回 503。

### 安全檢查

- [x] 所有檔案存取經過 VFS（本 Phase 未新增檔案存取）
- [x] 所有 API 與 `/ws` 都經過驗證；`/ws` 檢查 Origin，並持續重新驗證 Session
- [x] 事件依權限過濾（`VFS.CanSee`、任務擁有者）
- [x] gRPC socket 0600；`jobs.db` 0600
- [x] 錯誤訊息不含內部細節
- [ ] 上傳、終端機：不適用於本 Phase

### 已知問題

1. 上游串流重連期間的事件會遺失；前端若需要準確狀態，重新連線後應重新查詢（`GET /api/jobs`、重新列出目錄）。
2. 處理器必須尊重 `ctx` 才能被即時取消；不理會的處理器在返回後才會標記為 canceled，關閉服務時也會等待它。
3. 任務在執行中被中斷時，重啟後會從頭重新執行，處理器必須設計成可以重複執行（見 D5-2）。
4. 尚未清除舊任務紀錄（數量增長緩慢，Phase 9 加入保留期限）。

---

## Phase 4：fs-service 與 Gateway 串接（gRPC）— 已完成

### 完成項目

| 檔案 | 內容 |
|---|---|
| `proto/webos/fs/v1/fs.proto` | `FileService`：Stat/List/Mkdir/Move/Copy/Delete/Search + server-streaming `Watch` |
| `proto/webos/registry/v1/registry.proto` | `RegistryService`：Register/Heartbeat/Unregister（由 Gateway 提供） |
| `internal/pb/...` | `make proto`（buf lint + generate）產生 |
| `internal/rpc` | Unix socket 監聽（目錄 0700、socket 0600、清除殘留、拒絕非 socket／使用中／符號連結目錄）、Dial、metadata（`x-user-id`/`x-groups`/`x-request-id`）與攔截器、VFS→gRPC→HTTP 錯誤對應、`KeepRegistered` 自動註冊／心跳／重新註冊 |
| `internal/fsservice` | FileService 實作；Watch 經 eventbus 訂閱，以 `VFS.CanSee` 過濾 |
| `internal/registry/grpc.go` | Registry 的 gRPC 介面 |
| `cmd/fs-service` | 服務主程式（註冊為 `fs`） |
| `cmd/gateway/fs.go` | `/api/fs/{stat,list,search,mkdir,move,copy,delete}`（經 gRPC）、`/api/fs/upload`、`/api/fs/download`（Gateway 直接經 VFS 串流）、`/api/registry` |
| `cmd/gateway/main.go` | 啟動 `gateway.sock` 註冊服務、連線 `fs.sock` |
| `internal/common` | `Config.EnsureVolumeRoots()`（首次啟動自動建立 volume 根目錄） |
| `scripts/smoke-fs.sh` | 以實際二進位檔執行的驗收腳本 |

### 驗收結果

`make test`、`make test-race`、`make build-all`、`GOARCH=arm64 go vet ./...` 全部通過。覆蓋率：gateway 86.4%、fsservice 94.8%、rpc 88.5%、fs-service 79.1%。

`scripts/smoke-fs.sh`（實際的 gateway + fs-service 行程）：

```
login                                   200
mkdir user:/docs                        201
upload user:/docs/hello.txt             201
list user:/docs                         {"entries":[{"name":"hello.txt","path":"user:/docs/hello.txt","size":11,...}]}
download                                hello world
download Range bytes=6-                 world (206)
traversal user:/../../etc/passwd        400
delete                                  204
stat after delete                       404
registry                                {"services":[{"name":"fs","version":"0.4.0",...}]}
gateway VmHWM before 1GiB upload: 58148 kB
upload 1GiB (chunked stream)            201 2.870093s
gateway VmHWM after  1GiB upload: 58296 kB
download 1GiB                           200 1073741824 bytes
gateway VmHWM after  1GiB download: 58308 kB
socket perms                            drwx------ .../run srw------- .../fs.sock srw------- .../gateway.sock
logs contain no password: OK
```

上傳／下載 1 GiB 時，Gateway 記憶體峰值只增加約 0.2 MB，不隨檔案大小成長（5.8 萬 kB 主要來自登入時的 argon2）。

攻擊測試（`cmd/gateway/fs_test.go`、`internal/fsservice`、`internal/rpc`）：
- 穿越／編碼穿越／NUL 在 download/stat/list/upload 一律回 400；透過符號連結的逃逸回 403，且回應不含實體路徑。
- 未登入的 10 個端點都回 401；缺 CSRF 標頭的上傳回 403。
- 上傳：禁止的副檔名回 415（不分大小寫）；Content-Length 超過上限或分塊串流超過上限都回 413，且不留下檔案；已存在的檔案需帶 `overwrite=1`（否則 409）；寫入唯讀 volume 回 403。
- 下載：一律 `attachment` + `octet-stream` + `CSP: sandbox` + nosniff。
- gRPC：缺少或偏造的身分 metadata 回 Unauthenticated；Watch 只送出呼叫者有權看到的事件（alice 收不到 bob 私人目錄的事件）。
- fs-service 停止時中繼資料操作回 503；上傳／下載仍可運作。
- 服務先於 Gateway 啟動會重試註冊；Gateway 重啟後自動重新註冊；服務關閉時取消註冊。

### 安全檢查

- [x] 所有檔案存取經過 VFS（上傳／下載也是）
- [x] 所有 API 都經過驗證（含 `/api/registry`）
- [x] 上傳有大小與類型限制；檔名由 VFS `ParsePath` 驗證（拒絕控制字元、保留名稱等）
- [x] gRPC socket 0600，目錄 0700
- [x] 錯誤訊息不含實體路徑（內部錯誤只記入伺服器日誌）
- [x] 日誌不含密碼／token
- [ ] 終端機：不適用於本 Phase

### 已知問題

1. Gateway 自己的 VFS 實例（上傳）產生的事件不會出現在 fs-service 的 `Watch` 中；Phase 5 的 `/ws` 會合併兩個來源。
2. 服務在別的行程，跨行程的檔案鎖只是盡力而為（見 Phase 1 已知問題 5）。
3. 上傳是單一請求的原始本文，尚不支援續傳（分塊斷點續傳留待 Phase 8／9 視需求加入）。

---

## Phase 3：事件匯流排與服務註冊 — 已完成

| 檔案 | 內容 |
|---|---|
| `internal/eventbus/bus.go` | 主題（精確 / `a.*` / `*`）、每訂閱者緩衝、`DropNewest`/`DropOldest` 策略與丟棄計數、Filter（供權限過濾）、發布永不阻塞 |
| `internal/registry/registry.go` | Register（回傳 instance ID）/Heartbeat/Unregister/Get/List/Sweep/Run；TTL 斷線偵測；宣告驗證與正規化；OnChange 回呼 |

### 驗收結果

- eventbus 覆蓋率 100%、registry 98.1%；`-race` 通過。
- `TestSlowSubscriberDoesNotBlockPublisher`：在不讀取的訂閱者（buffer 4）存在時發布 1000 筆，立即完成，丟棄 996 筆，快速訂閱者不受影響。
- `TestHeartbeatAndDisconnectDetection`：心跳維持存活；停止心跳超過 TTL 後從 List 消失，Sweep 發出 `expired` 事件，遲到的心跳被拒，重新註冊可恢復。
- `TestStaleInstanceCannotHeartbeatOrUnregister`：舊實例無法影響新實例。

### 已知問題

1. 兩者都是純函式庫，尚未接上 Gateway（Phase 4/5 會接上）。

---

## Phase 2：Auth + Session — 已完成

日期：2026-10-18

### 完成項目

| 檔案 | 內容 |
|---|---|
| `internal/db/sqlite.go` | SQLite 開啟（WAL、busy_timeout、foreign_keys、immediate tx）、`user_version` 遷移；檔案 0600、目錄 0700 |
| `internal/auth/password.go` | argon2id（PHC 格式）、常數時間驗證、拒絕異常參數 |
| `internal/auth/throttle.go` | 指數退避登入節流（帳號 + IP 兩個鍵） |
| `internal/auth/service.go` | 使用者 CRUD、Login/Validate/Logout/RevokeUser/PurgeExpired；token 只存 SHA-256 |
| `cmd/gateway/auth.go` | `/api/auth/login|logout|me`、`/api/admin/users*`；HttpOnly + SameSite=Strict cookie；CSRF 標頭；admin 檢查 |
| `cmd/gateway/main.go` | `gateway useradd [-groups admin,users] <name>`（密碼從 stdin 讀取） |

### 驗收結果

- `make test`、`make test-race`、`make build-all`（amd64 + arm64）全部通過。覆蓋率：gateway 85.5%、auth 87.8%、db 81.6%。
- 攻擊測試：暴力破解觸發 429 + Retry-After；未知帳號與錯誤密碼回應相同（皆跑 argon2）；過期／撤銷／登出後的 token 回 401；非 admin 呼叫 admin API 回 403；缺 CSRF 標頭回 403；偽造 cookie 回 401。
- 手動 smoke test（實際二進位檔）：useradd → login 200 → me 200 → 無 CSRF 標頭的 logout 403 → logout 204 → me 401；日誌中沒有密碼；`auth.db` 權限 0600。

### 安全檢查

- [x] API 驗證（除 `/healthz`、login 外皆需 session）
- [x] 日誌不含密碼／token
- [x] 錯誤不洩漏實體路徑
- [ ] 上傳、socket、終端機：不適用於本 Phase

### 已知問題

1. session 為固定 TTL（不滑動延長）。
2. 節流狀態只存在記憶體中，重啟後會歸零。
3. 每個 argon2 雜湊約 19 MiB 記憶體；同時最多雜湊 2 個，以免 RPi 記憶體耗盡。

---

## Phase 1：VFS 核心 — 已完成（待使用者確認）

日期：2026-10-18

### 完成項目

`internal/vfs`（純函式庫，未接網路，無新增外部依賴）：

| 檔案 | 內容 |
|---|---|
| `path.go` | `ParsePath`：`<volume>:/<path>` 解析與正規化；拒絕 `..`、多層百分號編碼穿越、反斜線、控制字元、無效 UTF-8、過長路徑/名稱、保留暫存名稱 |
| `volume.go` | `VolumeConfig`、`Principal`；owner / read / write / admin 群組權限；per-user volume（`Root/<UserID>`） |
| `resolve.go` | 逐段 `Lstat` + `EvalSymlinks` 圍欄檢查（含中間片段、懸空連結、迴圈）；條帶鎖 |
| `vfs.go` | `New`、`FileInfo`、`Event`（`Options.OnEvent` 回呼） |
| `ops_read.go` | `Stat`、`List`、`Open`（`File` 介面不暴露實體路徑）、`ReadRange`、`Search` |
| `ops_write.go` | `Write`（暫存檔 + fsync + rename）、`Mkdir`、`Move`（跨檔案系統 fallback）、`Copy`（先寫暫存名稱再 rename）、`Delete`（可選 `.trash` 回收桶） |
| `errors.go` | 錯誤類別 + `PathError`（訊息只含虛擬路徑；`Cause()` 僅供伺服器日誌） |

### 驗收結果

`make test` — 通過；`make test-race` — 通過；`make build-all` — 通過。

```
$ make test
go vet ./...
go test -count=1 ./...
ok      webos/cmd/gateway       0.011s
ok      webos/internal/common   0.019s
ok      webos/internal/vfs      0.920s

$ go test -cover ./internal/vfs/
ok      webos/internal/vfs      0.888s  coverage: 90.5% of statements

$ make test-race
ok      webos/cmd/gateway       1.036s
ok      webos/internal/common   1.077s
ok      webos/internal/vfs      4.907s
```

vfs 共 90 個測試／子測試全部通過。驗收項目對照：

| 驗收要求 | 測試 |
|---|---|
| `../` 穿越 | `TestTraversalRejectedByAllOps`：39 種惡意路徑 × 12 種操作（含 move/copy 的來源與目的地），全部回 `ErrInvalidPath`，外部檔案不變 |
| 編碼穿越（`%2e%2e`） | 同上，含 `%2e%2e`、`%2E%2E`、`.%2e`、`%252e%252e`（雙重）、`%25252e`（三重）、`..%2f`、`..%5c`、`%00` |
| 符號連結逃逸 | `TestSymlinkEscape`：12 種連結（絕對/相對/指向其他使用者/其他 volume/`/`/連結鏈/迴圈/懸空指向外部）× stat/open/write/list/copy/search/mkdir/move；`TestPerUserRootSymlinkRejected`；`TestTrashSymlinkRejected`；`TestSymlinkListAndSearchDoNotFollow`；`TestDeleteAndMoveEscapingLinkAffectLinkOnly` |
| 越權讀寫 | `TestPermissionMatrix`（無群組/讀/寫/admin/owner/多群組/空 ID/惡意 ID/大小寫仿冒 owner；未授權者無法探測檔案存在）；`TestReadOnlyUserCannotModify`；`TestPerUserIsolation` |
| 並行寫入同一檔案 | `TestConcurrentWritesSameFile`（16 寫者）；`TestReadersNeverSeePartialWrites`（讀者只見完整版本）；`TestConcurrentMkdir/Move/CopyToSameDestinationOneWins` |
| 原子寫入失敗不留半成品 | `TestAtomicWriteFailureKeepsOriginal`（讀取錯誤、ctx 取消、新檔失敗）；`TestAtomicWriteLeavesNoTempOnRenameFailure`；`TestCopyCanceledLeavesNothing` |
| （額外）錯誤不洩漏實體路徑 | `TestErrorsDoNotLeakPhysicalPaths` |

#### x86-64 / arm64 編譯

```
$ make build-all
GOOS=linux GOARCH=amd64 go build ./cmd/gateway
GOOS=linux GOARCH=arm64 go build ./cmd/gateway
$ CGO_ENABLED=0 GOOS=linux GOARCH=<arch> go build ./... && go test -c ./internal/vfs
linux/amd64: build ./... + vfs test binary OK   (ELF x86-64)
linux/arm64: build ./... + vfs test binary OK   (ELF ARM aarch64)
```

vfs 尚未連結進任何執行檔，故另外交叉編譯 vfs 測試程式，確認 arm64 可編譯（含 `syscall.Mkfifo` 等 Linux 專用呼叫）。arm64 測試程式尚未在 RPi4 實際執行。

### 安全檢查清單對照

- [x] 所有檔案存取經過 VFS：VFS 是唯一碰觸實體路徑的套件；使用者路徑不會直接傳給 `os.*`。
- [x] 權限檢查在任何檔案系統存取前執行。
- [x] 錯誤訊息不洩漏實體路徑（`PathError.Error()` 只含虛擬路徑；`File` 不提供 `Name()`）。
- [ ] API 驗證、上傳限制、gRPC socket、終端機：不適用於本 Phase。

### 已知問題 / 限制

1. ~~TOCTOU 殘餘風險~~：已於工具鏈升級後改用 `os.Root`（`openat2`/`RESOLVE_BENEATH` 語意）解決，見 `root_test.go` 與 DECISIONS D1-5。
2. 原子寫入未 fsync 父目錄：斷電時 rename 本身可能遺失（檔案內容不會半成品）。
3. volume 內的懸空符號連結也被視為 `ErrEscape`，無法經 VFS 使用（可刪除）。
4. 跨檔案系統 `Move` 的 fallback 路徑沒有自動化測試（需兩個不同檔案系統）；其核心 `copyCommit` 已由 `Copy` 測試覆蓋。
5. 鎖只在本行程內有效；之後若多個行程同時寫入同一 volume，`Move`/`Copy` 的「不覆寫」保證會降為盡力而為。

---

## Phase 0：專案骨架 — 已完成（使用者已確認）

日期：2026-10-18

### 開發環境

| 項目 | 狀態 |
|---|---|
| 主機 | Linux x86_64 |
| Go | go1.22.2 linux/amd64 |
| gcc | 有（`test-race` 可用） |
| `make` | **未安裝** |
| `buf` / `protoc` | **未安裝**（Phase 4 前需要） |
| qemu-aarch64 | 未安裝（無法在本機執行 arm64 二進位） |

### 完成項目

- Go module `webos`（Go 1.22），唯一外部依賴 `gopkg.in/yaml.v3 v3.0.1`。
- `Makefile`：`build`、`build-amd64`、`build-arm64`、`build-all`、`vet`、`test`、`test-race`、`proto`、`clean`。
- `buf.yaml` / `buf.gen.yaml`（buf v2），`proto/` 目錄。
- `internal/common`
  - `config.go`：預設值 → YAML → 環境變數，嚴格解碼與驗證。
  - `log.go`：`log/slog` JSON/Text 日誌，自動附加 context 中的 `request_id`。
  - `requestid.go`：128-bit 隨機 ID、外部 ID 格式驗證、context 存取。
  - `middleware.go`：`RequestIDMiddleware`、`AccessLogMiddleware`（只記 path，不記 query）。
- `cmd/gateway`：`GET /healthz` 回 `200 {"status":"ok"}`；HTTP 逾時設定；SIGINT/SIGTERM 優雅關閉。
- `docs/config.example.yaml`、`docs/DECISIONS.md`。

### 驗收結果

因本機沒有 `make`，以下以 Makefile 中**完全相同的指令**執行：

#### `make test`（= `go vet ./...` + `go test -count=1 ./...`）— 通過

```
$ go vet ./...
(無輸出)
$ go test -count=1 -cover ./...
ok      webos/cmd/gateway       0.014s  coverage: 51.3% of statements
ok      webos/internal/common   0.012s  coverage: 98.9% of statements
```

`make test-race`（`CGO_ENABLED=1 go test -race`）— 通過：

```
ok      webos/cmd/gateway       1.027s
ok      webos/internal/common   1.057s
```

`gofmt -l .` — 無需格式化的檔案。

#### `make build-arm64` / `make build-amd64` — 皆通過

```
$ CGO_ENABLED=0 GOOS=linux GOARCH=<arch> go build -trimpath -ldflags '-s -w' -o bin/linux-<arch>/gateway ./cmd/gateway
linux/amd64 OK
linux/arm64 OK

$ file bin/linux-*/gateway
bin/linux-amd64/gateway: ELF 64-bit LSB executable, x86-64, version 1 (SYSV), statically linked, stripped
bin/linux-arm64/gateway: ELF 64-bit LSB executable, ARM aarch64, version 1 (SYSV), statically linked, stripped
```

| 架構 | 編譯 | 二進位大小 | 實際執行 |
|---|---|---|---|
| x86-64 (linux/amd64) | 成功 | 5,599,384 B | 已執行，`/healthz` 200 |
| arm64 (linux/arm64, RPi4) | 成功 | 5,374,104 B | 未執行（本機無 qemu / RPi4） |

#### Gateway `/healthz` — 通過（amd64 實機執行）

```
$ WEBOS_GATEWAY_LISTEN=127.0.0.1:18080 ./bin/linux-amd64/gateway -config docs/config.example.yaml
$ curl -si http://127.0.0.1:18080/healthz
HTTP/1.1 200 OK
Cache-Control: no-store
Content-Type: application/json
X-Request-Id: 7fa27fea826e2dfb58a04bd6d73962a8
Content-Length: 15

{"status":"ok"}
```

- 存取日誌為 JSON 且帶 `request_id`。
- 送 SIGTERM 後輸出 `gateway shutting down` 並正常結束。
- 閒置 RSS 約 3.6 MB（目標：Gateway + 核心服務 < 150 MB）。

### 安全檢查清單對照

- [x] 檔案存取經 VFS：Phase 0 無檔案存取（設定檔路徑由管理者以 CLI 參數提供，非使用者輸入）。
- [ ] API 驗證與權限：Phase 0 只有 `/healthz`（公開健康檢查）；驗證於 Phase 2 實作。
- [x] 日誌不記錄 token：存取日誌只記錄 path，已有測試確認 query string 不會出現在日誌中。
- [x] 外部 `X-Request-ID` 經白名單驗證，防日誌注入（有測試）。
- 其餘項目（上傳、gRPC socket、終端機、錯誤訊息）不適用於本 Phase。

### 已知問題 / 待辦

1. **`make`、`buf` 未安裝**：Makefile 本身尚未在本機實際以 `make` 執行過。請執行
   `sudo apt install make` 後跑 `make test && make build-all` 再次確認。`buf` 於 Phase 4 前安裝即可。
2. **arm64 二進位未實際執行**：只確認可編譯且為正確的 aarch64 ELF。建議複製 `bin/linux-arm64/gateway` 到 RPi4 執行並 `curl /healthz`。
   （或安裝 `qemu-user-static` 在本機模擬。）
3. `cmd/gateway` 覆蓋率 51.3%：未覆蓋的是 `main()`/`run()` 的旗標解析與訊號處理；核心邏輯 `serve()`/`newHandler()` 已測試（含優雅關閉）。
4. 開發過程中編輯器在新建的 `.go` 檔中自動插入重複的 `package` 行，已修正；若再發生請檢查 VS Code Go 擴充設定。
