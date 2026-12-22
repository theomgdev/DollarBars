# Growth Compass: araştırma notu

English version: [README.md](README.md)

**Soru.** Herhangi bir grafikte, uzun vadede en hızlı büyüme için paranın ne kadarı piyasada durmalı ve para birden çok
aday piyasa arasında nasıl bölünmeli? Aşağıdaki her şey nedenseldir (geleceğe bakmaz), işlem maliyetleri düşülmüştür ve
ayar için hiç kullanılmamış yıllarda sınanmıştır. Bu bir araştırmadır, yatırım tavsiyesi değildir.

**Güncelleme, 2. tur (21 Aralık 2026).** Yayındaki motor artık Tempo Compass: para mumlarının ne kadar hızlı dolduğuna
göre %50'den uzaklaşıyor. Daha önce hiç kullanılmamış 22 piyasada dengelenen %50'yi geçen, on iki yeni motordan tek
motor oldu. Ayrıntılar aşağıdaki 2. tur bölümünde; 1. tur olduğu gibi duruyor.

**1. tur için tek paragrafta yanıt.** Sınadığımız hiçbir yöntem her piyasada ve her yılda en iyi payı seçmiyor; literatür de
hiçbirinin seçemeyeceğini söylüyor. En yaklaşanı *sabit paylar üzerinde evrensel portföy*: sermayenin %0, %10 … %100'ünü
tutmayı aynı para mumlarında, maliyetler düşülerek puanlar ve her birinin ne kadar büyüdüğüne göre ağırlıklandırılmış
ortalama payı tutar. Örneklem dışında (2023'ten Kasım 2026'ya, 21 Binance piyasası) 21 piyasanın 15'inde al ve tut'tan
hızlı büyüdü, düşüşü yaklaşık üçte bir daha azdı ve geriye dönüp seçilen en iyi sabit payın yılda 0,085 log büyüme
kadar gerisinde kaldı. O yıllarda düz, dengelenen bir %50 tutmayı geçemiyor; ona karşı üstünlüğü 2020–22'de, çöken
piyasalardan (LUNA, FTT) çekildiğinde geldi. Piyasayı daha aktif zamanlamaya çalışan her şey (trend kuralları, doğrudan
Kelly, volatilite zamanlaması) maliyetler ödenince örneklem dışında kaybetti.

## Veri

- Binance spot, `data.binance.vision` 1 dakikalık mumları, Ocak 2020 – Kasım 2026, 21 piyasa (USDT karşısında): BTC,
  ETH, BNB, XRP, ADA, SOL, DOGE, DOT, LTC, LINK, TRX, AVAX, BCH, ETC, XLM, FIL, UNI, ATOM, LUNA, FTT, MATIC. LUNA, FTT
  ve MATIC bilerek tutuldu: çöktüler ya da listeden çıktılar, böylece hayatta kalan yanlılığı dışarıda kalır. Üç günden
  uzun bir duraklama bir sembolü ayrı geçmişlere böler (LUNA'nın aynı sembolle yeniden çıkışı yeni bir piyasadır).
- Para mumları uygulamadaki gibi nedensel kurulur: dakikalar bölünmez, bir mum cirosu eşiğe ulaşınca kapanır. Eşik,
  son 30 günün ortalama günlük cirosunun 48'de biri, yani ortalama bir günün yaklaşık yarım saatlik parası.
- Aynı dakikalardan 30 dakikalık zaman mumları, zaman ile para karşılaştırması için.
- Eğitim: Mart 2020 – Aralık 2022. Test: Ocak 2023 – Kasım 2026. Ayarlar yalnızca eğitim döneminde karşılaştırıldı.

Maliyet: işlem gören her birim sermaye için 10 baz puan (indirimsiz Binance taker komisyonu), ayrıca 20 bp stres
koşusu. Her yöntem işlem yapmama bandıyla çalışır.

Test düzeneği bu klasörde (`single.ts`, `multi.ts`, `dsr.ts`, `metrics.ts`, `data.ts`) ve uygulamanın motorunu
`src/domain/allocation.ts` dosyasından içe aktarır; yani sayılar, uygulamanın çalıştırdığı kodun ta kendisine aittir.

## Sonuçlar: tek piyasa

Piyasalar üzerinden ortalama yıllık log büyüme (0,10 ≈ yılda +%10,5), geriye dönüp seçilen en iyi sabit paya göre
ortalama geride kalma, en kötü düşüşün medyanı, yıllık işlem hacmi (sermaye cinsinden) ve al ve tut'u geçen piyasa sayısı.

**Test, Ocak 2023 – Kasım 2026 (21 geçmiş, 10 bp)**

| Yöntem | Log büyüme/yıl | Medyan | En iyi sabite göre geride | Medyan en kötü düşüş | İşlem/yıl | Al ve tut'u geçen |
|---|---|---|---|---|---|---|
| Al ve tut | −0,083 | −0,041 | 0,213 | %81 | 0 | – |
| Volatilite hedefi %60 | −0,029 | 0,015 | 0,159 | %72 | 21 | 9/21 |
| Doğrudan Kelly 30 gün | −0,183 | −0,155 | 0,314 | %74 | 124 | 6/21 |
| Trend 16 gün aç/kapa | −0,385 | −0,279 | 0,515 | %87 | 356 | 4/21 |
| Pusula, trend kuralları | −0,095 | −0,083 | 0,226 | %47 | 123 | 8/21 |
| Pusula, sakin kurallar | −0,130 | −0,181 | 0,260 | %74 | 7 | 6/21 |
| Pusula, tüm kurallar | −0,029 | 0,000 | 0,159 | %54 | 56 | 11/21 |
| **Pusula, sabit paylar (yayında)** | **0,045** | **0,071** | **0,085** | **%52** | **0,2** | **15/21** |
| %50 tut, %5 bant | 0,065 | 0,090 | 0,066 | %49 | 1,0 | 15/21 |
| %30 tut, %5 bant | 0,066 | 0,090 | 0,064 | %32 | 0,7 | 12/21 |
| %70 tut, %5 bant | 0,032 | 0,065 | 0,098 | %64 | 0,7 | 17/21 |

**Eğitim, Mart 2020 – Aralık 2022 (22 geçmiş, 10 bp)**

| Yöntem | Log büyüme/yıl | Medyan | En iyi sabite göre geride | Medyan en kötü düşüş | İşlem/yıl | Al ve tut'u geçen |
|---|---|---|---|---|---|---|
| Al ve tut | −0,117 | 0,183 | 0,505 | %92 | 0 | – |
| Volatilite hedefi %60 | 0,221 | 0,247 | 0,167 | %70 | 33 | 9/22 |
| Doğrudan Kelly 30 gün | 0,319 | 0,211 | 0,069 | %75 | 92 | 9/22 |
| Trend 16 gün aç/kapa | 0,095 | 0,001 | 0,294 | %81 | 347 | 5/22 |
| Pusula, tüm kurallar | 0,358 | 0,204 | 0,031 | %60 | 51 | 13/22 |
| **Pusula, sabit paylar (yayında)** | **0,377** | **0,312** | **0,011** | **%67** | **0,7** | **15/22** |
| %50 tut, %5 bant | 0,220 | 0,281 | 0,169 | %63 | 2,4 | 15/22 |

Eğitimde LUNA 100 kat yükselip −%99,99'a indi, FTT çöktü: al ve tut yılda −4,77 ve −0,23 log kazandı, pusula +0,96 ve +0,28.

### Sağlamlık

| Kontrol | Pusula, test | Pusula, eğitim | Not |
|---|---|---|---|
| 10 yerine 20 bp maliyet | 0,045 | 0,377 | Değişmedi: yılda sermayesinin 0,2–0,7 katı işlem yapıyor. Trend aç/kapa −0,74'e düşüyor. |
| Para mumu yerine 30 dakikalık zaman mumu | 0,039 | 0,350 | Para mumu biraz daha iyi, kesin değil. En çok volatilite hedefi kazanıyor (−0,029 / −0,142). |
| Grafik yalnızca son 90 / 30 / 7 günü görüyor | 0,044 / 0,055 / 0,051 | – | Uygulamadaki okuma, yalnızca yüklenen pencereden kurulsa da sonucu koruyor. |
| Eğitimden öğrenilmiş ön dağılım | 0,018 | 0,420 | Eğitimde iyi, testte kötü: bırakıldı. |

### Aşırı uyum kontrolleri

- Hafıza (30/90/180/365 gün), öğrenme hızı η (0,5/1/2) ve bant (%2/5/10) için 36 ayar yalnızca eğitimde
  karşılaştırıldı. Eğitim sırası ile test sırası *ters* ilişkili (Spearman −0,62); eğitimin en iyisi (η = 2, %10 bant)
  testte sonuncu oldu. Bu yüzden yayındaki varsayılan eğitimin kazananı değil, ders kitabı seçimi: η = 1 Bayes kuralı,
  90 gün grafiğin en uzun penceresi, %5 bant. Test aralığının (0,009 – 0,057) ortasında duruyor.
- Tüm piyasalara eşit para koyan bir defterde yayındaki ayarın test Sharpe oranı yılda 0,43. Olasılıksal Sharpe oranı
  (gerçek Sharpe'ın sıfırın üstünde olma olasılığı) 0,80; çalışmada denenen yaklaşık 90 ayara göre düzeltilmiş (deflated)
  hâli 0,75 (`dsr.ts`). Bu umut verici ama kanıt değil: alışılmış 0,95 eşiğine göre test yılları tek başına şansı
  dışlayamıyor.

## Sonuçlar: birden çok piyasa

Birinin panele koyacağı türden küçük sepetler, ilk piyasanın para saatinde: BTC+ETH; BTC+ETH+SOL;
BTC+ETH+BNB+XRP+ADA; ETH+SOL+AVAX+DOT; BTC+DOGE+LTC; LINK+UNI+FIL+ATOM; BTC+ETH+SOL+BNB+XRP+DOGE; SOL+LUNA+FTT+AVAX.
Sekiz sepetin ortalaması:

| Yöntem | Test log büyüme/yıl | Test en kötü düşüş | Eğitim log büyüme/yıl | Eğitim en kötü düşüş |
|---|---|---|---|---|
| Grafiğin piyasasını tut | 0,295 | %63 | 0,299 | %82 |
| Eşit ağırlık 1/N | 0,163 | %72 | 0,586 | %85 |
| Ters volatilite | 0,146 | %71 | 0,655 | %82 |
| **Sepet pusulası (yayında)** | **0,136** | **%51** | **0,601** | **%64** |
| Her piyasa kendi pusulası ÷ N (`Compass basket` örneği) | 0,131 | %44 | 0,527 | %57 |
| Pusula sürüklenmeleriyle Kelly ortalama-varyans, sıkıştırılmış kovaryans, %50 tavan | 0,084 | %69 | 0,647 | %83 |

Sepet motoru tariflerin evrensel karışımı: nakit; %25–100 eşit ve ters volatilite sepetleri; her piyasa tek başına
%50 ve %100; her piyasa kendi pusula payında. Her tarif maliyetler düşülmüş log servetiyle puanlanır. Eğitimde eşit
sepete denk büyüdü, düşüşü dörtte bir daha azdı; testte büyümesinin %83'ünü korudu, düşüşü üçte bire yakın daha azdı.
2023–26'da grafiğin piyasasını (burada çoğunlukla BTC) tek başına tutmak her sepet yöntemini geçti: karışım 90 günlük
hafızada tek piyasaya tümüyle yığılacak kadar hızlı değil. Tahmini sürüklenmelerle ortalama-varyans Kelly en kötüsüydü:
en iyi görüneni seçip çöküşe kadar taşıyor; tahmin hatası literatürünün beklediği gibi (DeMiguel, Garlappi ve Uppal 2009).

## Nerede başarısız olur

- **Yalnızca yükselen bir piyasa.** Pusula aylarca kanıt görmeden nadiren %60–70'in üstüne çıkar; güçlü bir boğa
  piyasasının gerisinde kalır (2023–26 BTC: 0,196'ya karşı 0,328).
- **2023–26'da sabit %50 daha iyiydi.** Pusulanın üstünlüğü çöküşlerden çekilmesinden gelir; sakin yıllarda yakın
  geçmişin kazananına doğru kayması biraz maliyetli olur.
- **Kısa geçmiş.** Grafiğin yüklediğinden öğrenir; 1–7 günde okuma ortalarda kalır ve panel bunu söyler.
- **Düşüşler daha küçük, ama küçük değil.** En kötü düşüşün medyanı hâlâ %50 civarında.
- **Tek kazanan.** Tek bir piyasanın hükmettiği bir yılda hiçbir sepet yöntemi onu tutmaya yetişemez.

## 2. tur: yaratıcı, uyarlanabilir motor (21 Aralık 2026)

Proje sahibi Kelly tarzı boyutlandırmanın ötesinde bir şey istedi: her rejime ve grafiğe uyum sağlayan, likidite ve
"smart money" fikirlerini de deneyen, uyarlamanın bedelini (gecikme, savrulma, aşırı uyum) dürüstçe hesaba katan bir
motor. Test düzeneği `v2.ts`.

**Yeni veri.** Aynı 21 piyasa, her para mumuna iki alan daha eklenerek yeniden kuruldu: agresif alıcıların aldığı ciro
(Binance taker-buy) ve işlem sayısı. Bunlardan nedensel olarak şu özellikler hesaplandı: emir akışı dengesizliği (50 mum
üzerinden işaretli VPIN), CVD ile fiyat ayrışması, tempo (mumun her zamankine göre ne kadar hızlı dolduğu), balina boyu
(işlem başına ciro), likidite süpürmesi (son 50 mumun tepesini ya da dibini alıp içeri kapanan mum) ve emilim (hızlı
dolan ama fiyatı neredeyse oynatmayan mum).

**Daha adil bir dövüş.** Her motor bir hedef pay söyler ve %0,1 maliyet için büyüme açısından en iyi işlem yapmama
bandından işlem yapar (Gerhold, Muhle-Karbe ve Schachermayer). Sabit %50 de aynı bandı kullanır.

**Test yılları konusunda dürüstlük.** 1. tur, 2023–26'da dengelenen %50'nin kazandığını gösterdi ve bu bilgi 2. turun
tasarımını etkiledi; yani orijinal piyasalarda 2023–26 artık temiz değil. Bu yüzden **daha önce hiç kullanılmamış 22 yeni
piyasa** indirildi (NEAR, AAVE, ALGO, VET, SAND, MANA, AXS, CRV, EOS, THETA, ICP, HBAR, INJ, NEO, ZEC, DASH, COMP, SUSHI,
CHZ, ENJ, GALA, EGLD) ve karar kuralı veriye bakmadan önce yazıldı: yeni bir motor yalnızca yeni piyasalarda hem 2020–26
hem 2023–26'da yayındaki Growth Compass'ı ve sabit %50'yi geçerse ve sabit %50'ye karşı eşli t istatistiği 1,5'in
üstündeyse yerine geçer.

### Denenen motorlar (orijinal 21 piyasa, aynı bantla sabit %50'ye karşı)

| Motor | Fikir | 2023–26, %50'ye göre (t) | 2020–22, %50'ye göre |
|---|---|---|---|
| Growth Compass (1. tur) | sabit paylar üzerinde evrensel portföy | −0,023 (−5,5) | +0,127 |
| E1 Zaman ölçekli çapalı karışım | 7/30/90/365 gün/sonsuz hafızalı evrensel portföyler ve sabit %25/50/75 üzerinde Fixed-Share, ön ağırlığın yarısı %50'de | −0,010 (−3,3) | +0,071 |
| E2 Akış durumlu evrensel portföy | Cover–Ordentlich: her akış durumu için ayrı evrensel portföy | −0,234 (−7,0) | −0,173 |
| E3 Tempo durumlu evrensel portföy | aynısı, tempo durumlarıyla | −1,242 | −0,702 |
| E4 ONS akış politikası | yedi akış özelliğinden %50 etrafında eğim öğrenen Online Newton Step | −2,345 | −1,676 |
| E6 Akışla kapılanan karışım | E1, ama yalnızca akış alışılmadıkken uyarlanır | −0,005 (−4,7) | +0,031 |
| E7 Smart money eğim uzmanları | her özellik için bir uzman, %50 ± %25, Fixed-Share ile | −0,002 (−4,0) | +0,013 |
| X1 Çöküş koruması | %50; hızlı ve yavaş evrensel okumalar %30'un altına inince azaltır | −0,002 (−2,2) | +0,078 |
| E3h, E4s (E3/E4 çöktükten sonra yazılan onarımlar) | özellikler ve hedef bir gün boyunca yumuşatılmış | +0,006, +0,047 (2,0) | +0,051, +0,141 |

E2, E3 ve E4, uyarlamanın bedelini çıplak sayılarla gösteriyor: her mumda fikir değiştirebilen motor her mumda maliyet
öder. Bir günlük yumuşatma bunu düzeltti.

**Kazancı hangi özellik taşıyor?** E4s'in özellik grupları tek tek:

| E4s yalnızca… | 2023–26, %50'ye göre (t, kazandığı piyasa) | 2020–22, %50'ye göre |
|---|---|---|
| yedi özelliğin hepsi | +0,047 (2,0, 12/21) | +0,141 |
| likidite: akış, CVD ayrışması, balina, süpürme, emilim | −0,017 (−0,8, 3/21) | +0,090 |
| süpürme + emilim | +0,001 (1,1, 11/21) | +0,010 |
| akış + ayrışma | −0,008 (−0,3, 5/21) | +0,001 |
| balina boyu | −0,010 (−2,3, 5/21) | +0,097 |
| trend | −0,005 (−0,4, 6/21) | +0,139 |
| **tempo** | **+0,056 (4,7, 19/21)** | +0,054 |

Likidite ve smart money özellikleri bu ufukta boyutlandırmayı örneklem dışında iyileştirmedi; literatürle de uyumlu:
emir akışı yönü saniyelerden dakikalara kadar (maliyetin altında, birkaç baz puan) ve ötesinde oynaklığı öngörüyor.
Ayakta kalan tek özellik, para saatinin kendi hızı oldu.

### Yeni piyasalar (hiç kullanılmamış; 10 bp; yukarıdaki karar kuralı)

| Motor | 2020–26, %50'ye göre (t) | 2023–26, %50'ye göre (t, kazandığı) | 2020–22, %50'ye göre |
|---|---|---|---|
| Growth Compass (1. tur) | −0,001 (−0,2) | −0,021 (−6,5, 3/22) | +0,035 |
| E1 Zaman ölçekli çapalı karışım | −0,007 | −0,011 | +0,003 |
| X1 Çöküş koruması | −0,005 | −0,004 | −0,006 |
| E4s tüm özellikler | −0,027 | −0,002 | −0,067 |
| E4s yalnızca likidite | −0,026 | −0,032 | −0,013 |
| **Tempo Compass** (yalnızca tempo öğrenen) | **+0,027 (2,2)** | **+0,037 (2,0, 14/22)** | +0,009 |

Kuralı yalnızca Tempo Compass geçti. Orijinal piyasalarda en iyi görünen tüm özellikli öğrenici dahil diğerleri geçemedi;
bu bir aşırı uyumdu ve yeni piyasalar onu yakaladı.

### Yayına giren: Tempo Compass

%50'den başlar: hiçbir şey bilinmiyorken en çok dengeleme primini toplayan pay. Her mumda, mumun ne kadar hızlı dolduğunu
her zamanki hızına göre ölçer (10 günlük hafızayla −log(dakika) z-skoru, bir gün yumuşatılmış). θ × tempo/3 kadar eğilir
ve θ'yı, son hedefin kazandığı log büyüme üzerinden Online Newton Step ile öğrenir. Hedef bir gün yumuşatılır ve işlem
bandından geçer. θ 0,45'ten başlar: orijinal piyasalarda 2020–22 sonunda ulaştığı medyan değer (test yılları kullanılmadan
öğrenilmiş bir ön bilgi). 20 günlük mum görene kadar tam %50 tutar.

Öğrendiği şey (ön bilgisiz koşuda): θ, 45 piyasa geçmişinin 39'unda pozitif bitti. **Para mumları her zamankinden hızlı
dolarken daha çok, yavaşlarken daha az tut.** Hızlı gelen para ortalamada fiyatı da yanında taşıdı; parası çekilen piyasa
ortalamada aşağı kaydı.

| Yayındaki motor, 10 bp | 2020–26, %50'ye göre (t) | 2023–26, %50'ye göre (t, kazandığı) | 2020–22, %50'ye göre |
|---|---|---|---|
| Yeni piyasalar, uzun geçmiş | +0,048 (2,5) | +0,073 (3,3, 15/22) | +0,005 |
| Yeni piyasalar, grafik 90 gün görüyor | +0,016 (1,3) | +0,042 (3,5, 17/22) | −0,026 |
| Yeni piyasalar, grafik 30 gün görüyor | −0,005 | +0,022 (2,0) | −0,052 |
| Yeni piyasalar, grafik 7 gün görüyor | 0 (%50 tutar) | 0 | 0 |
| Orijinal piyasalar, uzun geçmiş | +0,048 (3,1) | +0,067 (4,8, 19/21) | +0,053 |
| Orijinal piyasalar, grafik 90 gün görüyor | +0,008 | +0,027 (3,6, 18/21) | +0,016 |
| Yeni piyasalar, uzun geçmiş, 20 bp | +0,032 (2,0) | +0,056 (2,8) | −0,011 |

Test yıllarında havuzlanmış Sharpe (her piyasaya eşit para): yeni piyasalarda sabit %50'nin 0,36'sına karşı 0,60; denenen
her motor sayılınca düzeltilmiş (deflated) Sharpe oranı 0,77.

### Kanıtlayamadıklarımız

- **Küçük bir üstünlük.** Dengelenen %50'ye göre yılda yaklaşık +%3 ile +%7, çoğu 2023–26'dan. 2020–22'de %50 ile
  aşağı yukarı başa baş ve çöküşlerden daha iyi çekilen 1. tur pusulasının gerisinde.
- **Kısa geçmiş zarar veriyor.** Grafik en çok 90 gün yüklüyor; 90 günde üstünlük yarıya iniyor, 30 günde tüm dönemde
  kayboluyor. Motor öğrendiğini ziyaretler arasında saklayabilseydi daha iyi olurdu.
- **Her yerde anlamlı değil.** Düzeltilmiş Sharpe 0,77, alışılmış 0,95 eşiğinin altında; yeni piyasalarda 2020–22 bir
  üstünlük göstermiyor.
- **Nedeni bir hipotez.** "Hızlı para fiyatı taşır" veriye ve hacim-getiri literatürüne uyuyor ama mekanizmayı
  kanıtlamadık.
- **Likidite ve smart money sinyalleri:** testlerimizde bu ufukta hiçbiri boyutlandırmaya yardım etmedi. Daha hızlı bir
  stratejide ya da başka bir kararda (giriş, stop) işe yarayabilirler; bunu sınamadık.

## 3. tur: alıcılar ve satıcılar, ve üçüncü bir piyasa seti (22 Aralık)

Tempo Compass, taker akışı eklenerek (işaretli dengesizlik ve CVD eksi fiyat ayrışması, aynı öğrenici) ve değiştirilmeden,
daha önce hiç kullanılmamış üçüncü bir 22 piyasalık sette çalıştırıldı (`v2.ts` içinde `FLOW=1` ve `SHIP=1`). Dengelenen
%50'ye göre kazanç:

| | İlk 21, 2020–22 / 2023–26 | Yeni B, 2020–22 / 2023–26 / 2020–26 |
|---|---|---|
| Tempo Compass (uygulamadaki) | +0,053 / +0,067 (21'de 19) | −0,029 / **+0,046 (22'de 12)** / +0,018 |
| Yalnız tempo öğrenicisi | +0,054 / +0,056 | −0,014 / +0,026 / +0,011 |
| + ayrışma | +0,024 / +0,055 | −0,029 / +0,030 / +0,007 |
| + akış + ayrışma | +0,030 / +0,053 | −0,042 / +0,020 / −0,005 |
| Uygulamadaki, grafiğin gördüğü gibi (90 gün) | | −0,019 / +0,025 (22'de 13) / +0,009 |

Akış iki sette de öğreniciyi kötüleştirdi; pusula değişmedi. Üçüncü sette yine 2023–26'da önde, 2020–22'de geride kaldı;
üstünlük gerçek ama küçük ve düzensiz. Akış çalışmasının ayrıntıları: [research/flow](../flow/README_TR.md).

## Neden para mumları

Zaman saatinde sakin bir gece ile bir çöküş birer adım sayılır; birkaç sert mum her kuralın puanını belirler. Para
saatinde her mum aynı parayı taşır, getiriler aynı dağılıma daha yakındır. Bu veride, 2020–26 boyunca aynı sayıda mumla:

| Piyasa | Fazla basıklık, para mumu | Fazla basıklık, 30 dk mum |
|---|---|---|
| BTC | 19 | 64 |
| ETH | 17 | 41 |
| SOL | 10 | 28 |
| XRP | 31 | 73 |

Para mumları kalın kuyrukları 2,4 – 3,4 kat azaltıyor ama normal dağılımdan hâlâ uzak ve volatilite yine kümeleniyor.
Bu çalışmada en çok volatilite tahminine, pusulaya ise biraz yaradı: para mumları sorunu temizler, kolaylaştırmaz.

Kaynaklar ve yeniden üretme komutları İngilizce notta: [README.md](README.md).
