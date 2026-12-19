import type { LangCode } from './i18n/locale';

export type Translation = Record<LangCode, string>;
export interface ReleaseNote {
  id: number;
  version: string | null;
  icon: string;
  text: Translation;
}

// Append only. A null version is visible in the test world until release.
export const releases: ReleaseNote[] = [
  {
    id: 1,
    version: '1.5.0',
    icon: '🌐',
    text: {
      ja: '繁体字中国語、韓国語、タイ語を追加しました。言語は設定から切り替えられます。',
      en: 'Traditional Chinese, Korean and Thai are now available in Settings.',
      de: 'In den Einstellungen stehen jetzt traditionelles Chinesisch, Koreanisch und Thai zur Auswahl.',
      fr: 'Le chinois traditionnel, le coréen et le thaï sont disponibles dans les paramètres.',
      es: 'Ahora puedes elegir chino tradicional, coreano y tailandés en los ajustes.',
      pt: 'Agora você pode escolher chinês tradicional, coreano e tailandês nas configurações.',
      'zh-TW': '現在可以在設定中選擇繁體中文、韓文及泰文。',
      ko: '설정에서 중국어 번체, 한국어, 태국어를 선택할 수 있습니다.',
      th: 'ตอนนี้เลือกภาษาจีนตัวเต็ม เกาหลี และไทยได้ในการตั้งค่า',
    },
  },
  {
    id: 2,
    version: '1.6.0',
    icon: '📅',
    text: {
      ja: '公開サーバーの定期メンテナンスは毎日午前2時（日本時間）から約30分間になりました。',
      en: 'Scheduled maintenance on the public server now starts daily at 02:00 Japan time and lasts about 30 minutes.',
      de: 'Die Wartung des öffentlichen Servers beginnt jetzt täglich um 02:00 Uhr japanischer Zeit und dauert etwa 30 Minuten.',
      fr: 'La maintenance du serveur public commence chaque jour à 2 h, heure du Japon, et dure environ 30 minutes.',
      es: 'El mantenimiento del servidor público comienza cada día a las 02:00 (hora de Japón) y dura unos 30 minutos.',
      pt: 'A manutenção do servidor público começa diariamente às 2h (horário do Japão) e dura cerca de 30 minutos.',
      'zh-TW': '公開伺服器改為每天日本時間凌晨 2 點開始維護，約需 30 分鐘。',
      ko: '공개 서버 정기 점검이 매일 일본 시간 오전 2시부터 약 30분간 진행됩니다.',
      th: 'เซิร์ฟเวอร์สาธารณะปิดปรับปรุงทุกวันเวลา 02:00 น. ตามเวลาญี่ปุ่น ประมาณ 30 นาที',
    },
  },
  {
    id: 3,
    version: '1.7.0',
    icon: '🚌',
    text: {
      ja: '最初のバスを買うまで、次に押すボタンが光ります。メニューの「はじめかた」からいつでも再開できます。',
      en: 'Buttons now light up to guide you to your first bus. Reopen the getting started guide from the menu at any time.',
      de: 'Leuchtende Schaltflächen führen zum ersten Bus. Die Anleitung lässt sich im Menü erneut öffnen.',
      fr: 'Les boutons à utiliser pour acheter votre premier bus s’illuminent. Retrouvez le guide dans le menu.',
      es: 'Los botones se iluminan para guiarte hasta comprar tu primer autobús. Puedes retomar la guía desde el menú.',
      pt: 'Os botões se iluminam para ajudar você a comprar o primeiro ônibus. Retome o guia pelo menu.',
      'zh-TW': '購買第一輛公車前，下一步要按的按鈕會發光。隨時都能從選單重新開啟教學。',
      ko: '첫 버스를 구매할 때까지 다음에 누를 버튼이 빛납니다. 메뉴에서 언제든지 안내를 다시 열 수 있습니다.',
      th: 'ปุ่มจะแสดงแสงนำทางจนกว่าคุณจะซื้อรถเมล์คันแรก เปิดคู่มืออีกครั้งได้ทุกเมื่อจากเมนู',
    },
  },
  {
    id: 4,
    version: '1.7.0',
    icon: '📰',
    text: {
      ja: 'アップデート後に変更点をお知らせします。過去の記事もメニューの「Rivalines ニュース」で読めます。',
      en: 'See what changed after an update. Open Rivalines News in the menu to read earlier issues.',
      de: 'Nach Updates siehst du die Änderungen. Ältere Ausgaben findest du im Menü unter Rivalines Nachrichten.',
      fr: 'Découvrez les changements après chaque mise à jour. Retrouvez les anciens articles dans le menu Actualités Rivalines.',
      es: 'Tras cada actualización verás las novedades. Consulta las anteriores en Noticias de Rivalines en el menú.',
      pt: 'Veja o que mudou após cada atualização. Leia as edições anteriores em Notícias do Rivalines no menu.',
      'zh-TW': '更新後會顯示改動內容，也能在選單的「Rivalines 新聞」閱讀歷史消息。',
      ko: '업데이트 후 변경 사항을 알려 드립니다. 메뉴의 Rivalines 뉴스에서 이전 소식도 읽을 수 있습니다.',
      th: 'ดูสิ่งที่เปลี่ยนไปหลังอัปเดตและอ่านข่าวย้อนหลังได้ในเมนูข่าว Rivalines',
    },
  },
  {
    id: 5,
    version: '1.7.0',
    icon: '📖',
    text: {
      ja: 'マニュアルをゲーム内で読めます。上部の「ゲームに戻る」を押すと、元の地図に戻ります。',
      en: 'Read the manual in the game. Select “Back to game” at the top to return to your map.',
      de: 'Das Handbuch öffnet sich im Spiel. Oben geht es mit „Zurück zum Spiel“ wieder zur Karte.',
      fr: 'Consultez le manuel en jeu. En haut, « Retour au jeu » vous ramène à votre carte.',
      es: 'Lee el manual dentro del juego. Pulsa «Volver al juego» arriba para regresar al mapa.',
      pt: 'Leia o manual no jogo. Use “Voltar ao jogo” no topo para retornar ao mapa.',
      'zh-TW': '可在遊戲中閱讀手冊。按上方的「返回遊戲」即可回到原本的地圖。',
      ko: '게임 안에서 설명서를 읽고 상단의 ‘게임으로 돌아가기’를 눌러 원래 지도로 돌아갈 수 있습니다.',
      th: 'อ่านคู่มือในเกมได้แล้ว กด “กลับเข้าเกม” ด้านบนเพื่อกลับไปยังแผนที่เดิม',
    },
  },
  {
    id: 6,
    version: '1.7.0',
    icon: '🚌',
    text: {
      ja: '設定の「会社カラー」に、交通会社をイメージした8色を用意しました。好きな色を選んで「保存」を押してください。',
      en: 'Choose from eight transit-inspired company colors in Settings, then select Save.',
      de: 'Wähle in den Einstellungen eine von acht Farben für dein Verkehrsunternehmen und speichere die Auswahl.',
      fr: 'Dans les paramètres, choisissez une des huit couleurs inspirées des réseaux de transport, puis enregistrez.',
      es: 'Elige entre ocho colores inspirados en empresas de transporte en los ajustes y guarda tu elección.',
      pt: 'Escolha uma das oito cores inspiradas em empresas de transporte nas configurações e salve.',
      'zh-TW': '設定中的公司顏色新增八種以交通公司為靈感的配色。選好後按下儲存。',
      ko: '설정에서 운송 회사를 테마로 한 8가지 회사 색상 중 하나를 선택하고 저장하세요.',
      th: 'เลือกสีบริษัทจาก 8 สีที่ได้แรงบันดาลใจจากบริษัทขนส่งในการตั้งค่า แล้วกดบันทึก',
    },
  },
  {
    id: 7,
    version: '1.7.0',
    icon: '💬',
    text: {
      ja: 'チャットで日本語を入力するとき、変換中の文字が消えないようにしました。',
      en: 'Text being converted while typing Japanese in chat is no longer lost.',
      de: 'Beim Eingeben von Japanisch im Chat geht der gerade umgewandelte Text nicht mehr verloren.',
      fr: "Le texte en cours de conversion lors de la saisie du japonais dans le chat n'est plus perdu.",
      es: 'El texto en conversión al escribir japonés en el chat ya no se pierde.',
      pt: 'O texto em conversão ao digitar japonês no chat não se perde mais.',
      'zh-TW': '在聊天中輸入日文時，轉換中的文字不會再消失。',
      ko: '채팅에서 일본어를 입력할 때 변환 중인 글자가 사라지지 않습니다.',
      th: 'เมื่อพิมพ์ภาษาญี่ปุ่นในแชท ตัวอักษรที่กำลังแปลงจะไม่หายไปอีก',
    },
  },
  {
    id: 8,
    version: '1.8.0',
    icon: '🚌',
    text: {
      ja: 'コンピューターが運営するバス会社などの計画で、画面が一瞬止まるのを減らしました。あわせて、AI のバスと路線の数を減らしました。',
      en: 'Computer-run companies no longer make the game freeze briefly while planning, and they now run fewer buses and routes.',
      de: 'Computergesteuerte Unternehmen lassen das Spiel beim Planen nicht mehr kurz einfrieren und betreiben jetzt weniger Busse und Linien.',
      fr: "Les entreprises gérées par l'ordinateur ne figent plus brièvement le jeu pendant leur planification, et exploitent désormais moins de bus et de lignes.",
      es: 'Las empresas controladas por el ordenador ya no congelan el juego un instante al planificar, y ahora tienen menos autobuses y líneas.',
      pt: 'As empresas controladas pelo computador não travam mais o jogo por instantes ao planejar, e agora têm menos ônibus e linhas.',
      'zh-TW': '電腦經營的公司在規劃時不再讓遊戲瞬間停頓，電腦公司的巴士與路線也變少了。',
      ko: '컴퓨터가 운영하는 회사가 계획을 세울 때 게임이 잠깐 멈추는 현상을 줄였고, 버스와 노선 수도 줄였습니다.',
      th: 'บริษัทที่คอมพิวเตอร์บริหารไม่ทำให้เกมสะดุดชั่วขณะตอนวางแผนอีกต่อไป และมีรถเมล์กับเส้นทางน้อยลง',
    },
  },
  {
    id: 9,
    version: '1.8.0',
    icon: '🚏',
    text: {
      ja: 'バス停を置く前に、形式を選べるようになりました。通常型(左側・右側)と通過型はまっすぐな道路に、道路端型は行き止まりの道路の端に置けます。',
      en: 'You can now choose a bus stop form before placing it. Normal (left or right) and pass-through stops go on straight roads; road-end stops go at the end of a dead-end road.',
      de: 'Vor dem Bau einer Haltestelle kannst du jetzt ihre Form wählen. Normale (links oder rechts) und Durchfahrt-Haltestellen stehen an geraden Straßen, Straßenende-Haltestellen am Ende einer Sackgasse.',
      fr: "Vous pouvez désormais choisir le type d'arrêt avant de le poser. Les arrêts classiques (gauche ou droite) et de passage se posent sur une route droite, ceux de bout de route au bout d'une impasse.",
      es: 'Ahora puedes elegir el tipo de parada antes de colocarla. Las normales (izquierda o derecha) y de paso van en carreteras rectas; las de fin de calle, al final de una carretera sin salida.',
      pt: 'Agora você pode escolher o tipo de parada antes de colocá-la. As normais (esquerda ou direita) e de passagem vão em estradas retas; as de fim de rua, no fim de uma estrada sem saída.',
      'zh-TW': '設置站牌前可以先選擇形式。一般型（左側、右側）與通過型可設在筆直的道路上，道路盡頭型則設在死路的盡頭。',
      ko: '정류장을 설치하기 전에 형태를 고를 수 있습니다. 일반형(왼쪽·오른쪽)과 통과형은 직선 도로에, 도로 끝형은 막다른 도로의 끝에 설치할 수 있습니다.',
      th: 'ตอนนี้เลือกรูปแบบป้ายรถเมล์ก่อนวางได้แล้ว แบบปกติ (ซ้าย/ขวา) และแบบผ่านวางบนถนนตรง ส่วนแบบปลายถนนวางที่ปลายถนนตัน',
    },
  },
  {
    id: 10,
    version: '1.8.0',
    icon: '🚏',
    text: {
      ja: 'バス停の見た目を新しくしました。道路の形に合わせて配置が変わり、交差点にはみ出さないようになりました。',
      en: 'Bus stops have a new look. Their layout now follows the shape of the road, and they no longer spill into junctions.',
      de: 'Haltestellen sehen jetzt neu aus. Ihre Anordnung folgt der Straßenform, und sie ragen nicht mehr in Kreuzungen hinein.',
      fr: 'Les arrêts de bus ont un nouveau look. Leur disposition suit la forme de la route et ils ne débordent plus sur les carrefours.',
      es: 'Las paradas de autobús tienen un nuevo aspecto. Su disposición sigue la forma de la carretera y ya no invaden los cruces.',
      pt: 'As paradas de ônibus têm um novo visual. A disposição segue o formato da estrada e elas não invadem mais os cruzamentos.',
      'zh-TW': '站牌換上了新外觀。配置會依道路形狀調整，也不會再延伸到路口。',
      ko: '정류장의 모습이 새로워졌습니다. 도로 모양에 맞춰 배치가 바뀌고, 교차로를 침범하지 않습니다.',
      th: 'ป้ายรถเมล์มีหน้าตาใหม่ การจัดวางปรับตามรูปทรงของถนน และไม่ล้ำเข้าไปในทางแยกอีกต่อไป',
    },
  },
  {
    id: 11,
    version: '1.8.1',
    icon: '💬',
    text: {
      ja: '開発用の表示(FPS など)を、スマホでも読みやすくしました。画面上部の時計を5回タップすると開きます。',
      en: 'The developer display (FPS and more) is now easier to read on phones. Tap the clock at the top five times to open it.',
      de: 'Die Entwickleranzeige (FPS usw.) ist auf dem Smartphone jetzt besser lesbar. Fünfmal auf die Uhr oben tippen öffnet sie.',
      fr: "L'affichage développeur (FPS, etc.) est plus lisible sur téléphone. Touchez cinq fois l'horloge en haut pour l'ouvrir.",
      es: 'La pantalla de desarrollo (FPS y más) se lee mejor en el móvil. Toca cinco veces el reloj de arriba para abrirla.',
      pt: 'O painel de desenvolvimento (FPS etc.) ficou mais fácil de ler no celular. Toque cinco vezes no relógio no topo para abri-lo.',
      'zh-TW': '開發用的顯示（FPS 等）在手機上更容易閱讀了。連續點擊上方的時鐘五次即可開啟。',
      ko: '개발용 표시(FPS 등)를 스마트폰에서도 읽기 쉽게 했습니다. 화면 위쪽의 시계를 다섯 번 누르면 열립니다.',
      th: 'หน้าจอสำหรับนักพัฒนา (FPS เป็นต้น) อ่านง่ายขึ้นบนสมาร์ตโฟน แตะนาฬิกาด้านบนห้าครั้งเพื่อเปิด',
    },
  },
  {
    id: 12,
    version: '1.8.2',
    icon: '🚌',
    text: {
      ja: '街が増えたメインワールドで、画面が重くなる問題を直しました。売り出し中の物件の表示を、軽くしました。',
      en: 'Fixed the slowdown in the main world as it grew. Listings for properties on sale are now much lighter to draw.',
      de: 'Die Verlangsamung in der gewachsenen Hauptwelt wurde behoben. Angebote zum Verkauf stehender Grundstücke werden deutlich schneller gezeichnet.',
      fr: "Le ralentissement du monde principal, devenu plus grand, est corrigé. L'affichage des biens à vendre est beaucoup plus léger.",
      es: 'Se corrigió la lentitud del mundo principal al crecer. Los anuncios de propiedades en venta ahora son mucho más ligeros.',
      pt: 'Corrigimos a lentidão do mundo principal à medida que ele crescia. Os anúncios de propriedades à venda agora são bem mais leves.',
      'zh-TW': '修正了主世界變大後畫面變慢的問題。出售中物件的標示現在輕量許多。',
      ko: '커진 메인 월드에서 화면이 느려지던 문제를 고쳤습니다. 매물 표시가 훨씬 가벼워졌습니다.',
      th: 'แก้ปัญหาเกมช้าในโลกหลักที่ใหญ่ขึ้น การแสดงรายการทรัพย์สินที่ประกาศขายเบาลงมาก',
    },
  },
];

export function editions(preview: boolean) {
  return releases.filter((note) => preview || note.version !== null).reverse();
}
