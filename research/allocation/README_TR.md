# Growth Compass: araştırma notu

English version: [README.md](README.md)

**Soru.** Herhangi bir grafikte, uzun vadede en hızlı büyüme için paranın ne kadarı piyasada durmalı ve para birden çok
aday piyasa arasında nasıl bölünmeli? Aşağıdaki her şey nedenseldir (geleceğe bakmaz), işlem maliyetleri düşülmüştür ve
ayar için hiç kullanılmamış yıllarda sınanmıştır. Bu bir araştırmadır, yatırım tavsiyesi değildir.

**Tek paragrafta yanıt.** Sınadığımız hiçbir yöntem her piyasada ve her yılda en iyi payı seçmiyor; literatür de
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
