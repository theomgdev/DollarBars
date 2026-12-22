# Liquidity Map: araştırma notu

English version: [README.md](README.md)

**Fikir (Cahit'in).** Bir para mumu sabit bir para dilimidir. Her birini işlem gördüğü fiyatların üstüne serip bir ışın
gibi zamanda ileri taşırsak ve ışınlar üst üste binerse, arka plan paranın sürekli buluştuğu yerde koyulaşır. Bu da,
yalnızca para mumlarından, bekleyen emirlerin nerede durduğuna dair bir ipucu verir.

**Harita ne yapar.** `src/domain/liquidity.ts`. Her mum bir birim ekler: yarısı tepe–dip boyunca, yarısı gövdeye eşit
yayılır. Izgara (yüklenen pencere üzerinde 160 doğrusal fiyat satırı) gerçek zamanda bir yarı ömürle söner (varsayılan
7 gün); i. sütun, i. mum kapandığında bilinenlerdir. Asla geriye bakmaz.

**Sınanan soru.** Fiyat koyu bir banda ulaştığında, açık bir banda göre daha sık geri döner mi?

**Yöntem.** `levels.ts`. Grafiğin yüklediği gibi 90 günlük para mumu pencereleri (günde yaklaşık 48 mum). 14 günlük
ısınmadan sonra her 24 mumda bir, kapanıştan 1–8 tipik hareket uzaktaki her fiyat satırı o sütuna göre etiketlenir
(tipik hareket X = o penceredeki ortanca mum aralığının 3 katı): *yoğun* = sütunun en yoğun satırının en az %60'ı olan
yerel tepe, *açık* = en fazla %20. Fiyatın o satıra 3 gün içinde ulaşması beklenir; ulaştığında hangisinin önce geldiğine
bakılır: geliş yönünün tersine X kadar geri çekilme (*tuttu*) ya da X kadar içinden geçme (*kırıldı*). Hiçbir şey
uydurulmadı. İlk 21 piyasada 2, 7 ve 30 günlük yarı ömre bakıldı; 22 yeni piyasa çalıştırılmadan önce grafik için 7 gün
seçildi.

**Sonuçlar** (dokunuşların tutma oranı; aynı uzaklıkta yoğun ve açık).

| Piyasalar | Dönem | 1–2 X uzakta | 2–4 X uzakta | 4–8 X uzakta |
|---|---|---|---|---|
| İlk 21 | 2020–22 | %52,2 / %50,6 | %55,2 / %52,6 | **%61,5 / %56,1** |
| İlk 21 | 2023–26 | %50,8 / %50,4 | %55,1 / %52,1 | **%59,0 / %53,2** |
| Yeni 22 | 2020–22 | %53,3 / %51,7 | %55,4 / %53,9 | **%62,0 / %57,5** |
| Yeni 22 | 2023–26 | %50,3 / %51,8 | %53,5 / %53,3 | **%60,6 / %55,2** |

Her satırda yaklaşık 3.000–3.500 uzak yoğun dokunuş var; dokunuşlar zamanda örtüştüğü için sayılar kanıttan büyük
görünür.

**Okuma.**
- Fiyattan uzaktaki koyu bir bant, aynı uzaklıktaki açık bir banda göre fiyatı yaklaşık 5 puan daha sık önce geri
  çevirdi; her iki piyasa grubunda ve her iki dönemde.
- Fiyata yakın (1–2 X) fark yoktu; 2–4 X'te küçüktü ve yeni piyasalarda güvenilir değildi.
- Tüm uzaklıklar birlikte alınınca neredeyse avantaj yok (ilk 21, 2023–26: %53,0'a karşı %52,0), çünkü dokunuşların
  çoğu yakında.
- Önceki bir bulgu, "fiyat yoğun bölgelerde daha uzun oyalanıyor", uzaklık eşleştirilince kayboldu: yoğun satırların
  fiyata daha yakın olmasından geliyordu.

**Ne değildir.** Emir defteri değildir (bunun için uygulamanın okumadığı derinlik verisi gerekir), al ya da sat sinyali
de değildir. Paranın nerede buluştuğunu gösteren bir haritadır; uzaktaki koyu bantların dönüş noktası olma eğilimi
mütevazı ama tekrarlanabilir.

## 2. tur: eski paranın solması (21 Aralık, Cahit'in fikri)

Cahit, pozisyon tutan insanların davranışını izleyen bir solma istedi: beklerler, sabırları tükenir, hâlâ bekleyenler
fiyat giriş noktalarına dönünce çıkar. `liquidity.ts`'e iki parça eklendi:

- **Patience solması**: kuvvet yasası (ağırlık ≈ zamanın karekökünün tersi; ayarın onda birinden otuz katına altı yarı
  ömrün karışımı), insan unutması ve gecikme iskontosunda görülen biçim. Ağırlığın çoğu günler içinde gider; ince bir
  kuyruk haftalarca kalır.
- **Geri dönüşte erime**: bir mum bir satırdan geçtiğinde, orada bekleyenin o payı mum kendi parasını eklemeden önce
  silinir (eğilim etkisi: zararda pozisyon tutanlar başa başta çıkar).

Puan: üç uzaklık bandında ortalama alınan yoğun eksi açık tutma oranı (yakın ve uzak eşit sayılır), 2020–26.

| Solma kuralı (ilk 21 piyasa) | Puan | 1–2 / 2–4 / 4–8 X | Puanı > 0 olan piyasa |
|---|---|---|---|
| Yarı ömür 7g (ilk sürüm) | +3,1 | +0,9 / +2,8 / +5,7 | 15/21 |
| Yarı ömür 30g | +2,0 | −0,6 / +0,9 / +5,6 | 15/21 |
| Patience 3g | +3,5 | +1,2 / +3,0 / +6,4 | 18/21 |
| Patience 7g | +2,9 | +0,4 / +2,2 / +6,1 | 18/21 |
| Yarı ömür 7g, %50 erime | +4,6 | +2,8 / +4,5 / +6,5 | 18/21 |
| Yarı ömür 7g, %20 erime | +5,0 | +3,2 / +5,1 / +6,7 | 20/21 |
| Patience 7g, %10 / %20 / %30 / %50 / %100 erime | +5,3 / +5,4 / +5,1 / +4,5 / +3,0 | | 21 / 20 / 20 / 19 / 15 |
| Patience 14g, %20 erime | +4,8 | +2,5 / +4,5 / +7,4 | 19/21 |
| **Patience 3g, %20 erime** | **+5,9** | **+4,1 / +5,9 / +7,6** | **21/21** |

On üç kural denendi, kazanan bu yüzden olduğundan iyi görünür. 22 yeni piyasa çalıştırılmadan önce kural yazıldı: orada
her iki dönemde ilk sürümü geçerse varsayılan olsun.

| Yeni 22 piyasa | Puan | 1–2 / 2–4 / 4–8 X | 2020–22 | 2023–26 | > 0 olan |
|---|---|---|---|---|---|
| Yarı ömür 7g (ilk sürüm) | +1,8 | −0,2 / +0,8 / +5,0 | +2,5 | +1,4 | 15/22 |
| **Patience 3g, %20 erime** | **+3,5** | **+1,6 / +3,3 / +5,7** | **+4,3** | **+3,0** | **19/22** |

Geçti ve varsayılan oldu. İşin çoğunu erime yaptı; patience üstüne biraz ekledi.

**Alıcı mı satıcı mı (Cahit'in ikinci fikri).** `sides.ts` koyu satırları yukarı mumların (≥%60) mı aşağı mumların
(≥%60) mı kurduğuna göre ayırır. İlk 21 piyasada fiyatın üstündeki yukarı-mum satırları daha çok tuttu (%55–56'ya karşı
%51–52), sanki artık zararda olan alıcılar başa başta satıyormuş gibi. Yeni 22'de 2020–22'de tersine döndü (%49'a karşı
%56) ve fiyatın altındaki satırlar istikrarlı bir desen göstermedi. Önceden yazılan kural (iki taraf, iki dönem, yeni
piyasalar) tutmadı; bu yüzden uygulamada yok.

**Yeniden üretmek.** Veri, Growth Compass çalışmasıyla aynı işten gelir (`research/allocation/build-data.mjs`).

```
npx vite-node research/liquidity/levels.ts -- <klasör>[,<klasör>] 2,7,30
npx vite-node research/liquidity/fade.ts -- <klasör>[,<klasör>] ["varyant,varyant"]
npx vite-node research/liquidity/sides.ts -- <klasör>[,<klasör>]
```

## 3. tur: dolma süresi, para saati, sağlam ayarlar, yeniden alıcı ve satıcı

Cahit'in fikri: dakikalar içinde dolan bir mum aynı anda davranan bir kalabalıktır, arkasındaki para daha güçlü ve
haritadaki izi daha ağır olmalı; saatler süren bir mum dağınık, şüpheci paradır. `harness.ts` ortak testi tutar,
`speed.ts` her mumun ağırlığını (ya da solma saatini) ölçekler, `robust.ts` ayarları tarar, `roles.ts` bandı kimin
kurduğuna gerçek agresif alıcı hacmi ve dolma hızıyla yeniden bakar. Geri kalan her şey yayındaki varsayılandır (sabır
3 gün, %20 erime).

| Haritayı kurma yolu | İlk 21 | Yeni 22 |
|---|---|---|
| **Eşit ağırlık (varsayılan)** | **+5.9 (21/21)** | **+3.5 (19/22)** |
| Hızlı mum daha çok sayılır (hız^0.5) | +4.7 (18/21) | +3.1 (17/22) |
| Hızlı mum daha çok sayılır (hız^1) | +3.0 (16/21) | |
| Yavaş mum daha çok sayılır | +4.6 (21/21) | +3.2 (17/22) |
| Para saati (saatle değil işlem gören parayla solma) | +5.1 (20/21) | +2.6 (18/22) |
| Yarım para saati | +5.6 (20/21) | |
| Büyük ortalama işlem daha çok sayılır | +5.2 (20/21) | |
| Hızlı dolup az oynayan mum daha çok sayılır (emek/sonuç) | +4.3 (18/21) | |
| Tek yönlü agresif akış daha çok sayılır | +5.3 (20/21) | |
| Agresif alıcı parası iki kat sayılır | +5.7 (21/21) | |

Hız bekleyen emri değil saldırganlığı gösteriyor: hızlı mum çoğu zaman ince bir defterin içinden koşan paradır ve o
fiyatlar sonra daha iyi tutmuyor. Her dolar mumu aynı paradır ve onu aynı saymak en iyisi. Duvar saati para saatini
geçiyor; bu sabır fikrine uyuyor: insanlar ciro ile değil saat ve günle vazgeçiyor.

**Ayar taraması.** Hafıza (gün) ve dönüşte eriyen pay, sabır solması:

| Hafıza | %0 | %10 | %20 | %30 | %50 | (ilk 21 / yeni 22) |
|---|---|---|---|---|---|---|
| 1 | +4.9 / +2.1 | +6.1 / +3.3 | +6.0 / +3.4 | +6.3 / +2.8 | +5.5 / +2.6 | |
| 2 | +3.9 / +1.9 | +5.8 / +3.5 | +5.9 / +3.9 | +5.7 / +2.8 | +5.2 / +2.6 | |
| **3** | +3.5 / +2.2 | +5.5 / +3.5 | **+5.9 / +3.5** | +5.3 / +2.9 | +4.9 / +2.6 | |
| 5 | +3.4 / +2.3 | +5.3 / +3.6 | +5.4 / +3.6 | +5.2 / +3.3 | +4.6 / +2.7 | |
| 7 | +2.9 / +2.2 | +5.3 / +3.7 | +5.4 / +3.5 | +5.1 / +3.3 | +4.5 / +2.8 | |
| 14 | +2.5 / +2.6 | +4.8 / +3.7 | +4.8 / +3.6 | +4.7 / +3.4 | +3.9 / +2.6 | |

En çok fark, dönüşte paranın bir kısmının erimesinden geliyor (%0 her yerde en kötüsü); %10–20 iki sette de en iyi
bölge, 2–7 gün hafıza neredeyse fark etmiyor. Varsayılan bu düz bölgenin içinde, o yüzden korundu.

**Bandı kim kurdu.** Yoğun satırlar, kurucularının para ağırlıklı okumasına göre her piyasada üçe bölündü:

| Okuma (üst üçte bir eksi alt üçte bir, tutma oranı) | İlk 21 | Yeni 22 |
|---|---|---|
| Kurucular şimdi zararda (fiyatın üstünde alıcı, altında satıcı) | +0.0 (13/21) | +1.1 (13/22) |
| Hızlı mumlarla kurulmuş | +0.2 (12/21) | −0.3 (9/22) |
| Agresif alıcılarla kurulmuş | +2.8 (15/21) | +0.1 (8/22) |

Alıcı okuması yeni koşudan önce kural olarak yazıldı (toplam, üst ve alt hepsi > 0, 22 piyasanın 12'si) ve tutmadı.
Üçü de uygulamada yok.

```
npx vite-node research/liquidity/speed.ts -- <klasör>[,<klasör>] ["varyant,varyant"]
npx vite-node research/liquidity/robust.ts -- <klasör>[,<klasör>] [hafıza:erime,...]
npx vite-node research/liquidity/roles.ts -- <klasör>[,<klasör>]
```

## 4. tur: gövdeler mi iğneler mi?

Cahit'in sorusu: mumun içinde, sonra fiyatı tutan para nerede durur? `wicks.ts` her mumun parasını farklı paylarla tüm
aralığa, gövdeye, iğnelere (işlem görüp geri verilen fiyatlar) ya da iğnelerin dış üçte birine yayar; `rejection.ts`
çoğunlukla iğnelerle kurulmuş bir bandın ya da bugünkü fiyata bakan iğnelerle (fiyatın daha önce oradan geri çevrildiği)
kurulmuş bir bandın daha iyi tutup tutmadığına bakar. Geri kalan her şey yayındaki varsayılandır.

| Mumun parası nereye | İlk 21 | Yeni 22 |
|---|---|---|
| Yalnız tüm aralık | +6.1 (21/21) | +3.6 (19/22; 2020–22 +4.1, 2023–26 +3.3) |
| **Yarı aralık, yarı gövde (varsayılan)** | **+5.9 (21/21)** | **+3.5 (19/22; +4.3, +3.0)** |
| Aralık 75, gövde 25 | +5.9 (21/21) | |
| Aralık 50 iğne 50 / gövde 50 iğne 50 / gövde 40 aralık 40 uç 20 | +5.8 / +5.7 / +5.8 | |
| Aralık 25, gövde 75 | +5.5 (19/21) | |
| Yalnız gövde | +5.3 (19/21) | +3.3 (18/22) |
| Yalnız iğneler | +5.1 (19/21) | +3.1 (19/22) |
| Yalnız iğne uçları | +4.4 (18/21) | |

Gövde ve iğne aşağı yukarı aynı bilgiyi taşıyor; ikisi de tek başına bütün mum kadar iyi değil ve iğne uçları en zayıf
yer. Bir dolar mumunun parası gerçekten işlem gördüğü bütün fiyatlara yayılı. Yalnız tüm aralık, yeni koşudan önce şu
kuralla aday yazıldı: toplamda, iki dönemde de ve en az aynı sayıda piyasada varsayılanı geçerse yerine geçsin. Toplamda
berabere kaldı (+3.6'ya karşı +3.5) ve 2020–22'de kaybetti; varsayılan kaldı.

| Okuma (üst üçte bir eksi alt üçte bir, tutma oranı) | İlk 21 | Yeni 22 |
|---|---|---|
| Çoğunlukla iğnelerle kurulmuş bant | +0.2 (12/21) | +0.5 (13/22) |
| Şimdiki fiyata bakan iğnelerle kurulmuş bant | −0.5 (10/21) | −0.6 (9/22) |

Burada iğne kendi başına bir sinyal değil: fiyatın bir seviyeden bir kez geri dönmesi, tekrar döneceğini söylemiyor.

```
npx vite-node research/liquidity/wicks.ts -- <klasör>[,<klasör>] ["varyant,varyant"]
npx vite-node research/liquidity/rejection.ts -- <klasör>[,<klasör>]
```

## 5. tur: fiyat açık boşluklardan kayıp geçiyor mu?

Haritanın yardımı açık boşlukların piyasanın hızla geçtiği fiyatlar olduğunu söylüyordu. `linger.ts` bunu ileriye dönük
sınar: yoğun ya da açık bir satıra her dokunuşta (diğer testlerle aynı dokunuşlar), fiyatın herhangi bir yönde X
uzaklaşması kaç saat sürdü ("ayrılma"), içinden geçtiyse geçmesi kaç saat sürdü ("geçiş"). Saatler ayrıca, son üç günün
temposuyla X hareket etmek için gereken saatlere bölünür; böylece sakin bir piyasa yapışkan bant gibi görünemez.

| Yoğun ÷ açık, medyan süre | 1–2 X | 2–4 X | 4–8 X | 2020–22 | 2023–26 | Piyasa |
|---|---|---|---|---|---|---|
| İlk 21, ayrılma (ham saat) | 1.48 | 1.34 | 1.07 | 1.95 | 2.89 | 21/21 |
| İlk 21, ayrılma (tempoya göre) | 2.14 | 2.50 | 2.94 | 2.87 | 3.99 | 21/21 |
| İlk 21, geçiş (tempoya göre) | 2.61 | 2.70 | 2.65 | 2.94 | 4.30 | 21/21 |
| **Yeni 22, ayrılma (tempoya göre)** | **2.05** | **2.54** | **5.63** | **3.37** | **3.68** | **22/22** |
| **Yeni 22, geçiş (tempoya göre)** | **2.44** | **2.75** | **4.35** | **3.77** | **3.81** | **22/22** |
| Yeni 22, ayrılma / geçiş (ham saat) | 1.44 / 1.80 | 1.46 / 1.60 | 2.46 / 1.93 | 2.40 / 2.89 | 2.74 / 2.93 | 22/22 |

Yeni koşudan önce yazılan kural (tempoya göre oran her bantta ve iki dönemde iki ölçü için de 1.3'ün üstünde, 22
piyasanın en az 18'inde) 22'sinin hepsinde geçti. Haritanın en net etkisi bu: fiyat koyu bantlarda yavaşlıyor, açık
boşluklardan iki üç kat hızlı kayıp geçiyor. Yardım metni artık bunu söylüyor.

```
npx vite-node research/liquidity/linger.ts -- <klasör>[,<klasör>]          # ham saat
NORM=1 npx vite-node research/liquidity/linger.ts -- <klasör>[,<klasör>]   # tempoya göre
```

## 6. tur: alıcılar ve satıcılar, ve üçüncü bir piyasa seti (22 Aralık)

`flow.ts` her mumu gerçek taker akışına göre ağırlıklandırır ([research/flow](../flow/README_TR.md)) ya da pasif emirlerin
beklediği tarafa doğru serer. Bu tur için daha önce hiç kullanılmamış üçüncü bir 22 piyasalık set (Yeni B) indirildi;
böylece önceki her iddia da yeniden sınandı.

| Haritayı kurma biçimi | İlk 21 | Yeni A | Yeni B |
|---|---|---|---|
| **Eşit ağırlık (varsayılan)** | **+5,9 (5,1 / 6,5)** | **+3,5 (4,3 / 3,0)** | **+1,3 (4,4 / −0,8)** |
| Emilen mumlar daha çok sayılır | +5,3 | +3,5 | +1,6 |
| Emilen mumlar daha çok sayılır, ×2 | +5,2 | +3,7 | +2,1 |
| Her sürpriz daha çok sayılır | +5,9 | +4,1 | +1,7 |
| Devam eden mumlar daha çok sayılır | +6,3 (5,9 / 6,7) | +4,3 (5,2 / 3,7) | +1,6 (4,3 / −0,4) |
| Pasif tarafa doğru serilir, ×1 / ×2 | +5,2 / +4,9 | +3,5 / +3,3 | +1,6 / +1,8 |
| Yalnız aralık (4. tur) | +6,1 | +3,6 | +1,6 (4,4 / −0,4) |

(Puan önceki gibi; parantez içinde 2020–22 / 2023–26.) "Devam eden" için kural (iki yeni sette toplamda ve iki dönemde
varsayılanı geçmek) Yeni B'de 2020–22'de 0,1 puanla kaldı; yalnız aralık orada eşit çıktı. Varsayılan kalıyor.

Yeni B'de geri çevirme etkisi 2023–26'da neredeyse kayboldu. Hız etkisi kaybolmadı: hıza göre düzeltilmiş koyu ÷ açık,
uzaklık bandına göre 2,04 / 2,85 / 6,64 (ayrılma) ve 2,39 / 3,26 / 5,21 (geçme), iki dönemde 3,6–4,5, 22 piyasanın 22'sinde.
Bu yüzden yardım metni artık hıza dayanıyor ve geri çevirmeyi zayıf diye anıyor.
