# DollarBars

English: [README.md](README.md)

Yatay ekseni zaman değil **işlem gören para** olan mumlar. "Dakikada bir mum" yerine
"belli bir dolar tutarı el değiştirdikçe bir mum": bir likidasyon dalgası onlarca ayrıntılı
muma yayılır, sakin bir gece bir iki muma sığar. Fiyat hareketine hacimden bakan bir balıkgözü
mercek gibi düşünülebilir.

**Canlı sürüm:** https://dollarbars.cahitkarahan.com/

DollarBars bu mumların üstüne kurulmuş tam bir işlem çalışma alanıdır: çoklu grafik düzenleri,
indikatörler, çizimler, kâğıt üstünde işlem (paper trading), birbirini yapı taşı olarak
kullanabilen JavaScript stratejileri, haber etkisi, akış tarayıcı, piyasa karşılaştırma ve
replay ile pratik. Sunucusu yoktur, statik bir sitedir; her şey tarayıcınızda çalışır.

## Neden zaman mumu değil de para mumu

Zaman mumu (1 dk, 1 sa, 1 gün) ne kadar işlem olduğuna bakmadan *sabit bir sürede* ne olduğunu
gösterir:

- Sert, yüksek hacimli bir likidasyon ile ölü, sığ bir saat, 1 saatlik grafikte birer mum
  alır; oysa birinde yüz kat daha fazla bilgi vardır.
- Birçok indikatörün dayandığı istatistik varsayımları (aşağı yukarı bağımsız, normale yakın
  getiriler), mumlar saate göre değil *işleme göre* örneklendiğinde daha iyi tutar. Bu, piyasa
  mikroyapısı çalışmalarında uzun süredir bilinen bir fikirdir (dollar bars / volume bars).

DollarBars şunu sorar: *"Sabit bir para bütçesine ulaşmak için kaç dakikalık veri gerekiyor?"*
Bütçe dolduğu anda mum kapanır. Yoğun dönemler büyür, sakin dönemler küçülür. Hiçbir fiyat
uydurulmaz; her mum gerçek, kapanmış 1 dakikalık OHLCV mumlarından kurulur.

## Bir para mumu nasıl kurulur

1. **Kaynak çözünürlüğü.** Seçilen süre için 1 dakikalık OHLCV mumları çekilir; halka açık
   piyasa API'lerinin verdiği en ince çözünürlük budur.
2. **Hacim birimi.** Yüklü geçmişte **en çok para dönen tek dakika** bulunur. Bu değer
   bölünmez birimdir; tanım gereği başka hiçbir dakika onu aşamaz, bu yüzden bir dakika asla
   yapay alt mumlara bölünmek zorunda kalmaz.
3. **Biriktirme.** Boş bir mumdan başlanır, dakikalar sırayla eklenir. Biriken para hedefe
   (`birim × çarpan`) ulaştığı anda mum kapanır ve yenisi başlar.
4. **Uydurma yok.** Bir dakika her zaman bütün tutulur. Hedefi aşarsa mum biraz fazlasıyla
   kapanır; dakika içi fiyat yolu uydurulmaz, çünkü 1 dakikalık OHLCV bunun sırasını bilmez.

Algoritma `src/domain/volumeBars.ts` içinde, davranış testleri `src/domain/volumeBars.test.ts`
içindedir.

## Veri kaynakları

| Kaynak | Piyasalar | 1 dk geçmiş | Ciro | Canlı | Kurulum |
|---|---|---|---|---|---|
| Binance | Spot kripto | 90 gün | Gerçek (quote hacmi) | WebSocket | Yok. Bölgesel engelde `data-api.binance.vision` |
| Bybit | Spot kripto | 90 gün | Gerçek | 10 sn'de bir | Yok |
| OKX | Spot kripto | 30 gün | Gerçek | 10 sn'de bir | Yok |
| Coinbase Exchange | Spot kripto | 30 gün | Tahmini | 10 sn'de bir | Yok |
| Yahoo Finance | Dünya genelinde hisse, ETF, endeks, vadeli, döviz (`AAPL`, `^GSPC`, `XU100.IS`) | Yaklaşık 30 gün | Tahmini | 15 sn'de bir (borsa gecikmesi geçerli) | Kendi CORS proxy'niz |
| Twelve Data | Hisse, ETF, endeks, döviz, kripto | Plana bağlı | Tahmini | 60 sn'de bir | twelvedata.com'dan ücretsiz anahtar |

"Tahmini", kaynağın para değil adet bildirdiği anlamına gelir; ciro
`hacim × (yüksek + düşük + kapanış) / 3` ile yaklaşık hesaplanır ve uygulama bunu belirtir.

### CORS proxy (hisse, endeks ve haberler)

Yahoo ve çoğu haber akışı CORS başlığı göndermez, tarayıcının bir aracıya ihtiyacı olur.
`proxy/cloudflare-worker.js`, DollarBars'ın kullandığı halka açık, salt okunur uç noktaları
ileten hazır bir Cloudflare Worker'dır: Yahoo grafik ve arama, borsaların mum ve fiyat uç
noktaları ve yerleşik haber akışları (CoinDesk, Cointelegraph, Decrypt, Yahoo Finance
başlıkları, GDELT).

1. Ücretsiz bir Cloudflare hesabında: Workers & Pages → Create → Worker, dosyayı yapıştırın, Deploy.
2. DollarBars → Settings → "CORS proxy for Yahoo Finance and news" alanına
   `https://<worker-adınız>.workers.dev/?url={url}` yazın ve "Test with S&P 500" düğmesine basın.
3. İsteğe bağlı worker değişkenleri:
   - `ALLOWED_ORIGIN`: DollarBars adresiniz; başka siteler worker'ınızı kullanamaz.
   - `FEED_HOSTS`: Haber panelinde eklediğiniz ek RSS alan adları, virgülle ayrılmış
     (ör. `www.ft.com,feeds.bbci.co.uk`).

Proxy yokken de Haber paneli kendi eklediğiniz olayları ve tarayıcıya doğrudan cevap veren
akışları gösterir, hangi kaynağın proxy istediğini açıkça söyler. Ağınız bir kaynağı
engellerse diğer kaynaklar da proxy üzerinden yeniden dener. Proxy adresi yalnızca
tarayıcınızda tutulur.

## Neler yapabilirsiniz

Aşağıdakilerin hepsi para mumlarıyla çalışır. Zaman dilimi yoktur: ne kadar geçmiş
yükleneceğini ve her mumun ne kadar para tutacağını seçersiniz, fareyle yakınlaşıp
uzaklaşırsınız.

| Bölüm | Ne yapar | Nerede |
|---|---|---|
| Grafikler | Yan yana 1, 2, 3 ya da 4 grafik; her birinin kendi piyasası, geçmişi ve mum boyu. İsteğe bağlı bağlı artı imleci ve "her grafikte aynı piyasa". İmleç bir mumun üzerindeyken fiyat ekseni o mumun kapanışını ve her çizginin oradaki değerini gösterir | Sağ üstte düzen menüsü |
| Growth Compass | Uzun vadede, maliyetler düşüldükten sonra en hızlı büyüme için paranızın ne kadarını tutmanız gerektiği; para mumlarının dolma hızına göre eğilir. Tek piyasada (indikatör) ya da grafiğin piyasası ile izleme listenizden oluşan bir sepette (panel). 65 Binance piyasasında sınandı, 44'ü yapım sırasında hiç kullanılmadı | `I` → Allocation, `G` |
| Liquidity Map | Grafiği paranın el değiştirdiği yerlerde gölgeler: her para mumu işlem gördüğü fiyatların üstüne serilir ve zamanda ileri taşınır; koyu bantlar alıcı ile satıcının sürekli buluştuğu, açık boşluklar fiyatın hızla geçtiği yerleri gösterir | `I` → Liquidity |
| Alıcılar ve satıcılar | Binance'te her para mumunun ne kadarını takerların alıp ne kadarını sattığı: mum ayrıntılarında, *Buyers vs sellers*, *Cumulative delta* ve *Backed move* (hareketin akışın ödediği ve ödemediği kısmı) olarak, akış tarayıcıda ve scriptlerde | `I` → Buyers and sellers |
| İndikatörler | 28 yerleşik çalışma (Growth Compass, Liquidity Map, Buyers vs sellers, Cumulative delta, Backed move, SMA, EMA, WMA, Hull, VWAP, Bollinger, Keltner, Donchian, SAR, SuperTrend, Ichimoku, ADX/DMI, Aroon, RSI, MACD, Stochastic, Stoch RSI, CCI, Williams %R, ROC, ATR, MFI, OBV). Bir çalışmanın birden çok kopyası aynı anda çalışabilir | `I` |
| Çizimler | Trend çizgisi, ışın, yatay ve dikey çizgi, kutu, Fibonacci, ölçüm (hareket, süre, dönen para), sabitlenmiş VWAP, not. Sürükleme, stil, kilit, gizleme; piyasa başına saklanır | Sol ray, `Alt` + harf |
| Kâğıt üstünde işlem | Canlı fiyatlarla sanal para: piyasa, limit ve stop emirleri, kâr al ve zarar durdur, ayarlanabilir komisyon, kayma ve kaldıraç. Emirler grafikte durur ve sürüklenebilir. Günlük, her işlemin nedenini saklar | `T` |
| Scriptler | Kendi JavaScript indikatör ve stratejileriniz, ana iş parçacığı dışında çalışır. Scriptler birbirini yapı taşı olarak çağırır, tek ya da çok piyasada işlem yapar, geçmişte tam raporla test edilir ve bot olarak kâğıt üstünde canlı çalışabilir | `E` |
| Alarmlar | Fiyat geçer, yükselir, düşer, çizilmiş bir çizgiye değer ya da "para hücum ediyor" (bir mum belirlenen dakikadan hızlı doldu). İzin verilirse tarayıcı bildirimi | `A` |
| Haber ve akış | Kripto ve hisse akışlarından başlıklar, GDELT dünya haberleri ve kendi eklediğiniz olaylar. Her kaydın ardından gelen hareket ve paranın ne kadar hızlandığı, o piyasanın kendi sıradan hareketlerine göre sıralanır. Patlamalar, mumların her zamankinden kat kat hızlı dolduğu bölümleri işaretler. Seçtiğiniz an grafikte büyük ve turuncu çizilir; grafikteki bir haber işaretine tıklamak da onun satırını seçer | `N` |
| Akış tarayıcı | Bir piyasa listesinde paranın şu an en hızlı nereye aktığını, arkasındaki hareket ve patlamalarla bulur | `S` |
| Karşılaştırma | En fazla üç piyasayı grafiğin altında % değişim olarak, bu grafiğin para mumlarının kapanışında okur; her birinin ne kadar birlikte hareket ettiğini gösterir | `C` |
| Replay | Geleceği gizler, geçmişte mum mum ilerler ya da 1× ile 10× arası oynatır. Yol boyunca al, sat, çevir ve kapat ile pratik yaparsınız; kararlarınız puanlanır | `R`, sonra `Space`, `←` `→` |
| İzleme listesi | Canlı fiyat, 24 saatlik değişim ve ciro ile listeler. Satırlar sürüklenerek sıralanır | `W` |
| Komut paleti | Tüm piyasalar ve tüm komutlar tek arama kutusunda | `Ctrl` `K` |
| Yedek | Tüm scriptleri, çizimleri, alarmları, izleme listelerini, kâğıt hesabı ve düzeni tek dosyaya kaydeder, istediğiniz tarayıcıda geri yükler | Settings |
| Uygulama olarak kur | Site tarayıcı menüsünden kurulup kendi penceresinde açılır. Kendi dosyaları önbelleğe alınır, ağ yokken de açılır; piyasa verisi asla önbelleğe alınmaz | Tarayıcı menüsü → Yükle |
| Script bağlantısı | Bir scripti bağlantının içine koyar (sıkıştırılmış, `#` işaretinden sonra; hiçbir sunucu görmez). Bağlantıyı açan kişi eklemeden önce kodu okur | Script editörü → Copy link |

### Growth Compass

Platformun kendi göstergesi, para mumları için yapıldı. Tek bir soruyu yanıtlar: **uzun vadede, işlem maliyetleri
düşüldükten sonra en hızlı büyüme için paranızın ne kadarı bu piyasada olmalı?**

- **Nasıl karar verir.** Paranızın yarısından başlar; hiçbir şey bilinmiyorken dengelemeden en çok kazanan pay budur.
  Sonra para saatini okur: her para mumunun her zamanki hızına göre ne kadar hızlı dolduğunu. Mumlar kapandıkça, log
  büyüme üzerinde Online Newton Step ile, para hücum ederken ne kadar eğilmesi, para çekilirken ne kadar geri çekilmesi
  gerektiğini öğrenir. Maliyetinize göre en iyi işlem yapmama bandından işlem yapar; 20 günlük mum görene kadar tam %50 tutar.
- **Grafikte** (`I` → Allocation): tek çizgi, şu an tutulacak pay; noktalı çizgi %50. %50'nin üstünde para her
  zamankinden hızlı geldiği için daha çok, altında daha az tutar. Ayarlarında nasıl okunacağı yazar; karşılaştırmak
  isteyen üç ek çizgiyi (hedef, evrensel, en iyi sabit) oradan açabilir. Bir değerin üstüne gelince ne olduğu görünür.
- **Sepet için** (`G`): grafiğin piyasası için kadran ve para saatinin kalp atışı; ardından grafiğin piyasası ve izleme
  listenizden en fazla yedi piyasa, her tarifin ne kadar büyüdüğüne göre karıştırılır (nakit, eşit ve sakin sepetler,
  her piyasa tek başına).
- **Scriptlerde:** `use('Growth Compass').allocation` (0–100), ayrıca `.target`, `.universal` ve `.best`. Editörde
  *Ride the compass* ve *Compass basket* örnekleri var.

Testlerin sonucu, daha önce hiç görmediği 22 Binance piyasasında, işlem başına %0,1 maliyetle (aynı bantla dengelenen
%50'ye göre yıllık log büyümedeki fark ve kazandığı piyasa sayısı):

| Yeni piyasalar | 2020–26 | 2023–26 | 2020–22 |
|---|---|---|---|
| Growth Compass, uzun geçmiş | +0,048 | +0,073 (22'de 15) | +0,005 |
| Grafiğin gördüğü gibi, 90 gün | +0,016 | +0,042 (22'de 17) | −0,026 |

Sonradan eklenen ve daha önce hiç kullanılmamış üçüncü bir 22 piyasalık sette 2023–26'da yine %50'nin önündeydi (+0,046,
22'de 12; grafiğin gördüğü gibi +0,025), 2020–22'de gerisindeydi (−0,029), 2020–26 boyunca +0,018. Emir akışı, likidite
süpürmesi, emilim ve "smart money" öğrenicileri dahil on iki motor denendi; yeni piyasalarda yalnızca para saatinin hızı
ayakta kaldı, ona alıcı/satıcı akışı eklemek denendiği iki sette de sonucu kötüleştirdi. Üstünlük küçük, çoğu 2023–26'dan geliyor ve grafik yalnızca 90 gün yüklediğinde yarıya
iniyor. Çalışmanın tamamı, kaybeden her motor ve kaynaklar [research/allocation/README_TR.md](research/allocation/README_TR.md)
dosyasında. Bu bir araştırma aracıdır, yatırım tavsiyesi değildir.

### Liquidity Map

Bir para mumu sabit bir para dilimidir; işlem gördüğü fiyatlar, o dilim için alıcı ile satıcının buluştuğu yerdir.
Liquidity Map her mumu kendi aralığının üstüne serer (yarısı tüm tepe–dip boyunca, yarısı gövdede) ve bir ışın gibi
zamanda ileri taşır; böylece paranın buluşmaya devam ettiği yerde arka plan koyulaşır, fiyatın hızla geçtiği yerde açık
kalır. Son mumun sağında bugünkü harita ileri taşınır. Yalnızca para mumlarından çizilir, emir defterinden değil.

Eski para, insanların bir pozisyonu bırakma biçimiyle solar. **Patience** (varsayılan) insan hafızası ve iradesi gibi
solar: önce hızlı, sonra giderek yavaş (saatlerden aylara pek çok yarı ömürden kurulan bir kuvvet yasası); böylece
tutanların çoğu birkaç günde gider, inatçı birkaçı haftalarca bekler. Fiyat bir seviyeden geri geçtiğinde orada bekleyen
paranın %20'si ayrılır, tıpkı başa baş noktasında çıkan sahipler gibi; birkaç ziyareti atlatan bant güçlüdür. Klasik sabit
sönüm **Half-life**, hafıza ve geri dönüşte erime oranı ayarlarda bir tık uzaklıkta.

Grafiğin yüklediği gibi 90 günlük pencerelerle 43 Binance piyasasında sınandı: fiyat bir satıra ulaştığında önce geri
döndü mü? 21 piyasada on üç solma kuralı karşılaştırıldı; varsayılan sonra hiç görmediği 22 piyasada bir kez denendi.

| Koyu eksi açık bant, fiyatı geri çevirme oranı (2020–26 tümü) | İlk 21 | Yeni 22 |
|---|---|---|
| Yarı ömür 7 gün (ilk sürüm) | +3,1 puan | +1,8 puan (22'de 15 piyasa) |
| **Patience 3 gün, geri dönüşte %20 erime (varsayılan)** | **+5,9 puan** | **+3,5 puan (22'de 19)** |

Fark fiyattan uzak bantlarda en büyük (yaklaşık 6 puan). Üçüncü bir 22 piyasalık sette +1,3 puana indi (2020–22'de +4,4,
2023–26'da −0,8); yani geri dönme etkisi zayıf. Tutan etki hızda: piyasanın o anki hızı hesaba katılınca fiyat, aynı
uzaklıktaki koyu bir bandı açık bir boşluğa göre yaklaşık 2–3 kat daha uzun sürede geçti; üç setteki 65 piyasanın hepsinde
(önceden yazıldı, iki yeni sette doğrulandı). Sağ kenardaki çubuklar ekrandaki son
mum için parayı fiyat fiyat gösterir; ayarlardan kapatılabilir. Paranın nerede buluştuğunu
gösteren bir haritadır, al ya da sat sinyali değildir. Bantları alıcının mı satıcının mı kazandığına göre ayırma fikri
ilk 21 piyasada umut verdi, yeni 22'de tutmadı; bu yüzden uygulamada yok. Ardından mumları dolma hızına göre
ağırlıklandırmak, duvar saati yerine "para saati"yle soldurmak ve bantları agresif alıcı ya da satıcıya göre ayırmak
denendi; hepsi iki veri setinde de düz eşit ağırlıktan zayıf çıktı. Gövde ve iğne aşağı yukarı aynı bilgiyi taşıyor,
iğne kendi başına bir sinyal değil; her mumu tüm aralığına ve gövdesine birlikte yaymak denenen her şey kadar iyi. Varsayılan ayarlar geniş, düz bir bölgenin ortasında
(2–7 gün hafıza, dönüşte %10–20 erime hemen hemen aynı puanı alıyor), yani şanslı bir nokta değil. Mumları gerçek
alıcı/satıcı akışına göre ağırlıklandırmak (emilen, devam eden, pasif tarafa serilen) da testlerini geçemedi. Ayrıntılar:
[research/liquidity/README_TR.md](research/liquidity/README_TR.md).

### Alıcılar ve satıcılar

Binance, takerların aldığı parayı (satış emrini yiyerek) sattıkları paradan (alış emrini yiyerek) dakika dakika ayrı verir.
Para grafiğinde her mum aynı parayı tutar; bu yüzden hacmin mumları hâlâ birbirinden ayıran kısmı bu ayrımdır. DollarBars
bunu tüm uygulamada taşır: mum ayrıntıları, üç indikatör, akış tarayıcı ve scriptler (`bar.buy`, `bar.sell`, `ta.delta()`,
`ta.cvd()`, `ta.backed()`). Diğer kaynaklar bunu vermez; oralarda bu görünümler boş kalır.

65 piyasadaki testlerin sonucu (kurallar iki yeni set okunmadan önce yazıldı):

| Soru | Yanıt |
|---|---|
| Hareketin akışın ödemediği kısmı, ödediği kısımdan daha çok geri verilir mi? | Evet, iki yeni setin her döneminde 22 piyasanın 20–22'sinde |
| Büyük ödenmemiş düşüşleri almak, taraf başına 12 bp ile aynı kuralın tüm düşüşe uygulanmasını geçer mi? | Evet, iki yeni sette 2020–22'de ve 2023–26'da (aynı süre tutmaya göre yılda +0,09 ile +0,15 log büyüme; 22'de 12–17 piyasa) |
| Emilim mumları (tek yönlü yoğun akış, hareket yok) sonraki hareketi gösterir mi? | Hayır |
| Ayrım, hareketin üstüne, düz bir yön ya da oynaklık tahminini iyileştirir mi? | Pek az ve her sette değil |
| Tempo Compass'a ya da Liquidity Map'e yardım eder mi? | Hayır |

Tüm not: [research/flow/README_TR.md](research/flow/README_TR.md).

### Bir dakikada scriptler

İndikatör her mumda bir kez, eskiden yeniye çalışır ve ne çizileceğini döndürür:

```js
indicator({
  name: 'Distance from fair',
  inputs: { length: 20 },
  levels: [0],
  onBar({ bar, ta, inputs }) {
    const fair = ta.ema(bar.close, inputs.length);
    return { distance: (bar.close / fair - 1) * 100 };
  },
});
```

Strateji her mum kapanışında sermayenin ne kadarını piyasada istediğini döndürür
(1 = tamamen long, 0 = düz, -0.5 = yarı short). Emirler bir sonraki dakikanın açılışında
dolar; strateji az önce gördüğü fiyattan işlem yapamaz.

```js
strategy({
  name: 'Ensemble',
  onBar({ use }) {
    const trend = use('Trend rider').weight;     // başka bir strateji
    const panic = use('Buy the panic').weight;   // ve bir başkası
    const votes = [trend, panic].filter(Number.isFinite);
    if (votes.length) return votes.reduce((a, b) => a + b, 0) / 2;
  },
});
```

- `use(ad, girdiler)` yerleşik bir indikatörü ya da başka bir scripti aynı mumlarda çalıştırır
  ve son değerlerini verir (strateji için `.weight`).
- `universe: ['BTCUSDT', 'ETHUSDT', ...]`, `onTicker` ve `onPortfolio` ile birden çok piyasada
  aynı anda işlem yapılır; her piyasa mumlarını kendi hızında üretir.
- `bar` içinde `open`, `high`, `low`, `close`, `volume`, `baseVolume`, `duration` (mumun dolma
  süresi), `minutes` ve `live` vardır. `ta.tempo(n)` mumların her zamankinden ne kadar hızlı
  dolduğunu söyler: piyasanın nabzı.
- Backtest raporu getiri, Sharpe, Sortino, Calmar, düşüş, kazanma oranı, kâr faktörü, piyasada
  kalma oranı, al-tut karşısında sermaye eğrisi, her işlem ve her dolum içerir.

Editörde örnekler (Tempo, Effort vs result, Crowd mood, RSI with tempo filter, Trend rider,
Buy the panic, Breakout with flow, Ensemble, Momentum rotation) ve tam bir başvuru belgesi vardır.

### Klavye

| Tuş | İşlev |
|---|---|
| `/` | Piyasa seç |
| `Ctrl` `K` | Komut ve piyasa ara |
| `1`–`5` | Geçmiş: 1, 3, 7, 30 ya da 90 gün |
| `F` / `L` | Tümünü sığdır / en yeniye git |
| `I` / `E` | İndikatörler / script editörü |
| `C` / `R` | Karşılaştır / replay |
| `W` `T` `N` `A` `S` | İzleme listesi, kâğıt işlem, haberler, alarmlar, tarayıcı |
| `G` | Growth Compass: ne kadar tutmalı |
| `Alt` + harf | Çizim araçları (`Alt` `T` trend çizgisi, `Alt` `F` Fibonacci, ...) |
| `?` / `Esc` | Yardım / kapat |

### Verileriniz tarayıcınızda kalır

Hesap da sunucu da yoktur. Ayarlar, izleme listeleri, çizimler, scriptler, kâğıt hesaplar,
alarmlar ve haber notları bu tarayıcının yerel deposunda tutulur; indirilen geçmiş, sonraki
açılış hızlı olsun diye IndexedDB'de saklanır. Sayfadan çıkan istekler yalnızca kullandığınız
piyasa ve haber kaynaklarına, varsa kendi proxy'nize gider. Site verilerini silmek her şeyi
siler; bu yüzden yedek almak iyi olur (Settings → Backup).

## Yerelde çalıştırma

```bash
npm install
npm run dev       # http://localhost:5173
npm run test
npm run build     # dist/ klasörüne üretim derlemesi
npm run lint
```

## Yayın

`main` dalına push, `.github/workflows/deploy.yml` iş akışını çalıştırır: lint, test, derleme
ve `dist/` klasörünün GitHub Pages'e yayını. Depo ayarlarında bir kez Pages → **Source: GitHub
Actions** seçmek yeterlidir.

## Uyarı

DollarBars bir piyasa yapısı görselleştirme aracıdır. Buradaki hiçbir şey yatırım tavsiyesi
değildir.
